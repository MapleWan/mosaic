import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnsafeLlmBaseUrlError, allowPrivateLlmBaseUrl, createSafeLlmFetch } from './safe-fetch.js';

/**
 * SSRF 防线的行为契约（这一层是 ChatOpenAI 唯一的外发通道，跑不通就等于没有防护）。
 *
 * 用假 fetch 而不是 stub 全局：createSafeLlmFetch 第二参就是注入点，
 * 这样既能观察它究竟往 fetch 里塞了什么（redirect / signal），也不污染同进程其它用例。
 */

const PUBLIC_URL = 'https://api.example.com/v1/chat/completions';

function fakeResponse(url = PUBLIC_URL): Response {
  // 只用到 createSafeLlmFetch 读取的 url 字段；真实 Response 的 url 无法由 init 指定
  return { url, ok: true, status: 200 } as Response;
}

/** 记录被挡下的 (url, stage)，供「审计回调不得被吞」的断言复用 */
function createHarness(options: Parameters<typeof createSafeLlmFetch>[0] = {}) {
  const blocked: Array<[string, string]> = [];
  const fetchImpl = vi.fn(async (..._args: unknown[]) => fakeResponse());
  const wrapped = createSafeLlmFetch({ ...options, onBlocked: (url, stage) => blocked.push([url, stage]) }, fetchImpl);
  return { wrapped, fetchImpl, blocked };
}

beforeEach(() => {
  vi.unstubAllEnvs();
});

describe('allowPrivateLlmBaseUrl', () => {
  it('只认 true / 1 / yes，且大小写与空格不敏感', () => {
    for (const raw of ['true', 'TRUE', ' 1 ', 'Yes']) {
      expect(allowPrivateLlmBaseUrl({ LLM_ALLOW_PRIVATE_BASE_URL: raw })).toBe(true);
    }
  });

  it('缺省与其它取值一律按关闭处理（默认拒绝内网）', () => {
    expect(allowPrivateLlmBaseUrl({})).toBe(false);
    for (const raw of ['', '0', 'false', 'nope']) {
      expect(allowPrivateLlmBaseUrl({ LLM_ALLOW_PRIVATE_BASE_URL: raw })).toBe(false);
    }
  });
});

describe('createSafeLlmFetch：请求阶段拦截', () => {
  // 覆盖 loopback、私有段、链路本地（云元数据）、IPv6 回环与私有命名空间
  it.each([
    'http://localhost:11434/v1',
    'http://ollama.local:11434/v1',
    'http://127.0.0.1:8000/v1',
    'http://0.0.0.0:8080/v1',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.1.2.3/v1',
    'http://192.168.31.55:11434/v1',
    'https://172.16.0.9/v1',
    'http://[::1]:8080/v1',
    'http://[fd00::1234]:11434/v1',
    'http://[fe80::1]:11434/v1',
    'http://nas.internal/v1',
    'file:///etc/passwd',
    'ftp://192.168.1.1/',
  ])('拒绝 %s 且不会碰到 fetch', async (url) => {
    const { wrapped, fetchImpl, blocked } = createHarness();
    await expect(wrapped(url)).rejects.toBeInstanceOf(UnsafeLlmBaseUrlError);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(blocked).toEqual([[url, 'request']]);
  });

  it('相对地址被挡下，不给 baseURL 拼接留缝隙', async () => {
    const { wrapped, fetchImpl, blocked } = createHarness();
    const error = await wrapped('/v1/chat/completions').then(
      () => null,
      (caught: Error) => caught,
    );
    expect(error).toBeInstanceOf(UnsafeLlmBaseUrlError);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(blocked[0]?.[1]).toBe('request');
  });

  it('主机合法但端口越界时也会被挡下（new URL 比正则更严）', async () => {
    const url = 'https://api.example.com:70000/v1';
    const { wrapped, fetchImpl, blocked } = createHarness();
    const error = await wrapped(url).then(
      () => null,
      (caught: Error) => caught,
    );
    expect(error).toBeInstanceOf(UnsafeLlmBaseUrlError);
    expect((error as Error).message).toContain('不是合法的绝对 URL');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(blocked).toEqual([[url, 'request']]);
  });

  it('公网地址放行，并原样返回上游响应', async () => {
    const response = fakeResponse();
    const fetchImpl = vi.fn(async () => response);
    const wrapped = createSafeLlmFetch({}, fetchImpl);
    await expect(wrapped(PUBLIC_URL)).resolves.toBe(response);
  });
});

describe('createSafeLlmFetch：不给重定向留出口', () => {
  it('字符串入参会被强制 redirect: error，覆盖调用方的 follow', async () => {
    const { wrapped, fetchImpl } = createHarness();
    await wrapped(PUBLIC_URL, { method: 'POST', redirect: 'follow' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(PUBLIC_URL);
    expect(init.redirect).toBe('error');
    expect(init.method).toBe('POST');
  });

  it('Request 入参会重建副本，保留原始信息并改掉 redirect', async () => {
    const { wrapped, fetchImpl } = createHarness();
    const original = new Request(PUBLIC_URL, { method: 'POST', headers: { authorization: 'Bearer x' }, redirect: 'follow' });
    await wrapped(original);
    const [sent] = fetchImpl.mock.calls[0] as unknown as [Request];
    expect(sent).toBeInstanceOf(Request);
    expect(sent.url).toBe(PUBLIC_URL);
    expect(sent.method).toBe('POST');
    expect(sent.redirect).toBe('error');
    expect(sent.headers.get('authorization')).toBe('Bearer x');
  });

  it('响应落点是内网时仍然抛错——上游用 200 + 跳转绕过请求期校验也不管用', async () => {
    const fetchImpl = vi.fn(async () => fakeResponse('http://169.254.169.254/latest/meta-data/'));
    const blocked: Array<[string, string]> = [];
    const wrapped = createSafeLlmFetch({ onBlocked: (url, stage) => blocked.push([url, stage]) }, fetchImpl);
    await expect(wrapped(PUBLIC_URL)).rejects.toBeInstanceOf(UnsafeLlmBaseUrlError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(blocked).toEqual([['http://169.254.169.254/latest/meta-data/', 'response']]);
  });

  it('响应没有 url（手工构造的 Response）时不误伤', async () => {
    const fetchImpl = vi.fn(async () => fakeResponse(undefined as unknown as string));
    const wrapped = createSafeLlmFetch({}, fetchImpl);
    await expect(wrapped(PUBLIC_URL)).resolves.toBeDefined();
  });
});

describe('createSafeLlmFetch：signal 与放行开关', () => {
  it('调用方的 signal 会被带到下游，取消能传下去', async () => {
    const controller = new AbortController();
    const { wrapped, fetchImpl } = createHarness();
    await wrapped(PUBLIC_URL, { signal: controller.signal });
    const passed = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].signal;
    expect(passed).toBe(controller.signal);
    controller.abort();
    expect(passed?.aborted).toBe(true);
  });

  it('没有调用方 signal 但配了兜底超时时，下游拿到的是未终止的超时 signal', async () => {
    const { wrapped, fetchImpl } = createHarness({ timeoutMs: 5_000 });
    await wrapped(PUBLIC_URL);
    const passed = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].signal;
    expect(passed).toBeInstanceOf(AbortSignal);
    expect(passed?.aborted).toBe(false);
  });

  it('Request 上已有的 signal 与超时合并，而不是被丢掉', async () => {
    const controller = new AbortController();
    const { wrapped, fetchImpl } = createHarness({ timeoutMs: 5_000 });
    await wrapped(new Request(PUBLIC_URL, { signal: controller.signal }));
    const sent = (fetchImpl.mock.calls[0] as unknown as [Request])[0];
    expect(sent.signal).not.toBe(controller.signal);
    controller.abort();
    expect(sent.signal.aborted).toBe(true);
  });

  it('allowPrivate 打开后内网地址照放，本地自建模型才用得起来', async () => {
    const { wrapped, fetchImpl, blocked } = createHarness({ allowPrivate: true });
    await wrapped('http://127.0.0.1:11434/v1/chat/completions');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(blocked).toEqual([]);
  });

  it('环境变量能打开同一扇门（未显式传 allowPrivate 时）', async () => {
    vi.stubEnv('LLM_ALLOW_PRIVATE_BASE_URL', '1');
    const fetchImpl = vi.fn(async () => fakeResponse());
    const wrapped = createSafeLlmFetch({}, fetchImpl);
    await wrapped('http://localhost:11434/v1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('错误不会被静默吞掉：拦下时既不返回响应，也保留可识别的错误类型', async () => {
    const { wrapped } = createHarness();
    const error = await wrapped('http://127.0.0.1:8000/v1').then(
      () => null,
      (caught: unknown) => caught,
    );
    expect((error as Error).name).toBe('UnsafeLlmBaseUrlError');
    expect((error as Error).message).toContain('内网');
  });
});
