import { isPrivateLlmBaseUrl } from '@maple/shared';

/**
 * 服务端外发 LLM 请求的 fetch 包装（SSRF 防线）。
 *
 * 为什么要单独包一层：ChatOpenAI / openai SDK 会拿我们注入的 fetch 去真实请求用户填写的
 * baseUrl，而 baseUrl 是不可信输入。仅在保存配置时校验一次不够——重定向能把请求
 * 从公网地址搬到 169.254.169.254，绕过校验。所以：
 * - 强制 `redirect: 'error'`：任何 3xx 直接失败，不给跳转的机会；
 * - 请求前 + 响应后各做一次内网地址判定（response.url 是最终落地地址）；
 * - 只合并调用方 signal，不额外注入超时（流式响应会在超时点被掐断，
 *   超时交给 SDK 的 timeout 选项与 run 级 AbortController 负责）。
 */

/** 允许指向本机 / 内网地址的环境变量（本地自建模型场景），与配置服务同一语义 */
const ALLOW_PRIVATE_BASE_URL_ENV = 'LLM_ALLOW_PRIVATE_BASE_URL';

export function allowPrivateLlmBaseUrl(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[ALLOW_PRIVATE_BASE_URL_ENV]?.trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

/** 被 SSRF 防线挡下时抛出的错误；调用方转成 400 / 502，绝不静默放行 */
export class UnsafeLlmBaseUrlError extends Error {
  constructor(message = '不允许请求本机或内网地址') {
    super(message);
    this.name = 'UnsafeLlmBaseUrlError';
  }
}

function assertSafeUrl(raw: string, allowPrivate: boolean): void {
  if (allowPrivate) return;
  if (isPrivateLlmBaseUrl(raw)) throw new UnsafeLlmBaseUrlError();
}

/** openai SDK 实际会以单个 Request 对象调用 fetch，两种入参形态都要接住。
 * 注：本项目 Node 侧无 DOM lib，所以上层类型不写 RequestInfo，而写它在本环境的实际等价形式。 */
export type LlmFetchInput = Request | string | URL;

function describeInput(input: LlmFetchInput, init?: RequestInit): { url: string; request?: Request; init?: RequestInit } {
  if (typeof Request !== 'undefined' && input instanceof Request) {
    return { url: input.url, request: input, init };
  }
  if (typeof URL !== 'undefined' && input instanceof URL) {
    return { url: input.toString(), init };
  }
  return { url: String(input), init };
}

/**
 * 合并调用方 signal 与我们的超时 signal。
 * Node 20.3+ 起有 AbortSignal.any，本项目 engines 是 node >= 22.12。
 */
function mergeSignal(signal: AbortSignal | null | undefined, timeoutMs?: number): AbortSignal | undefined {
  if (!timeoutMs) return signal ?? undefined;
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export type SafeLlmFetchOptions = {
  /** 默认读环境变量；单测可注入 */
  allowPrivate?: boolean;
  /** 兜底超时：SDK 自己的 timeout 失效时仍能收口 */
  timeoutMs?: number;
  /** 被挡下时回调（供上层记审计 / 转成业务异常），不得吞掉错误 */
  onBlocked?: (url: string, stage: 'request' | 'response') => void;
};

/**
 * 产出可直接塞进 `ChatOpenAI` 的 `configuration.fetch` 的函数。
 *
 * 返回类型刻意保持 `(input, init) => Promise<Response>` 而非严格 `typeof fetch`：
 * SDK 侧的 Fetch 签名比 DOM 的宽松，收窄成两参更容易对齐。
 */
export function createSafeLlmFetch(
  options: SafeLlmFetchOptions = {},
  fetchImpl: typeof fetch = globalThis.fetch,
): (input: LlmFetchInput, init?: RequestInit) => Promise<Response> {
  const allowPrivate = options.allowPrivate ?? allowPrivateLlmBaseUrl();

  return async (input, init) => {
    const described = describeInput(input, init);
    try {
      assertSafeUrl(described.url, allowPrivate);
    } catch (error) {
      // 内网拦截是最主要的一条防线，漏掉回调的话上层记不到审计
      options.onBlocked?.(described.url, 'request');
      throw error;
    }
    if (!allowPrivate) {
      try {
        // 先解析一次，把 baseURL 拼接后的真实地址交给 isPrivateLlmBaseUrl
        // （它接受完整 URL；相对地址在此处会抛，属于非法输入，直接挡下）
        new URL(described.url);
      } catch {
        options.onBlocked?.(described.url, 'request');
        throw new UnsafeLlmBaseUrlError('服务地址不是合法的绝对 URL');
      }
    }

    const signal = mergeSignal(described.init?.signal ?? described.request?.signal ?? null, options.timeoutMs);
    let response: Response;
    if (described.request) {
      // Request 上已有的 signal 不能被改写，只能通过重建副本替换
      const rebuilt = new Request(described.request, { redirect: 'error', signal });
      response = await fetchImpl(rebuilt);
    } else {
      response = await fetchImpl(described.url, { ...described.init, redirect: 'error', signal });
    }

    // 3xx 在 redirect:'error' 下会直接 reject，这里兜住「上游用 200 + meta refresh」之类的间接跳转
    if (response.url) {
      try {
        assertSafeUrl(response.url, allowPrivate);
      } catch (error) {
        options.onBlocked?.(response.url, 'response');
        throw error;
      }
    }
    return response;
  };
}
