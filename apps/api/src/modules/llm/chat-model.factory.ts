import { Injectable } from '@nestjs/common';
import { ChatOpenAI } from '@langchain/openai';
import type { LlmReasoningEffort, LlmProvider } from '@maple/shared';
import { LlmModelConfigService, type ResolvedLlmCredentials } from './llm-model-config.service.js';
import { createSafeLlmFetch } from './safe-fetch.js';
import { resolveReasoningParams } from './reasoning-params.js';

/**
 * ChatOpenAI 工厂：把「用户配置的模型」变成 LangChain 可用的 chat model。
 *
 * 这是全项目唯一解密 API Key 并交给 SDK 的地方——密钥只在这里存在过，
 * 既不进 DTO 也不进日志。所有外发请求统一走 safe-fetch（禁重定向 + 内网复检）。
 */

/** 单次上游请求的兜底超时：必须大于 run 的墙钟预算，否则流式回答会被中途掐断 */
const LLM_REQUEST_TIMEOUT_MS = Number(process.env.AGENT_LLM_TIMEOUT_MS ?? 120_000);

/** 重试交给 SDK：429 / 5xx 会自动退避重试，我们不在此叠一层避免放大流量 */
const LLM_MAX_RETRIES = 2;

/**
 * 无 Key 的自定义端点（本地自建模型）也要过 SDK 的非空校验。
 * openai SDK 在 apiKey 为空串时会直接抛错，占位值不会被发送给不鉴权的端点之外的场景——
 * 真正的地址合法性仍由 assertBaseUrlAllowed + safe-fetch 把关。
 */
const PLACEHOLDER_API_KEY = 'not-required';

export type ChatModelHandle = {
  model: ChatOpenAI;
  /** 供审计与展示的非敏感元信息，不含 apiKey */
  meta: {
    configId: string;
    provider: LlmProvider;
    modelId: string;
    baseUrl: string;
    reasoningEffort: LlmReasoningEffort;
    contextWindow: number;
    /** 实际下发的思考参数键（没下发时为 null），排查「为什么档位没生效」用 */
    reasoningParamKeys: string | null;
  };
};

@Injectable()
export class ChatModelFactory {
  constructor(private readonly configs: LlmModelConfigService) {}

  /**
   * 解析凭据并构造模型。返回的 `meta` 让调用方（agents 模块）能拿到 modelId /
   * contextWindow 做预算裁剪与审计，而不必为了这些字段再解密一次。
   */
  async create(params: {
    userId: string;
    modelConfigId?: string;
    /** 逐 token 流式：SSE 聊天必须要；结构化输出走 withStructuredOutput 时 SDK 自行处理 */
    streaming?: boolean;
  }): Promise<ChatModelHandle> {
    const credentials = await this.configs.resolveRuntimeCredentials(
      params.userId,
      params.modelConfigId,
    );
    return this.fromCredentials(credentials, params.streaming ?? true);
  }

  /** 拆成独立方法便于单测注入假凭据，不需要碰数据库 */
  fromCredentials(credentials: ResolvedLlmCredentials, streaming: boolean): ChatModelHandle {
    const reasoningParams = resolveReasoningParams({
      provider: credentials.provider,
      modelId: credentials.modelId,
      effort: credentials.reasoningEffort,
    });

    const model = new ChatOpenAI({
      model: credentials.modelId,
      apiKey: credentials.apiKey || PLACEHOLDER_API_KEY,
      // baseURL 已由配置服务 normalize + 校验过；这里只负责拼接 chat/completions
      configuration: {
        baseURL: credentials.baseUrl,
        fetch: createSafeLlmFetch(),
        maxRetries: LLM_MAX_RETRIES,
        timeout: LLM_REQUEST_TIMEOUT_MS,
      },
      timeout: LLM_REQUEST_TIMEOUT_MS,
      maxRetries: LLM_MAX_RETRIES,
      streaming,
      // 流式下仍要拿 usage，否则预算里的 token 计数会全是 0
      streamUsage: true,
      modelKwargs: reasoningParams,
    });

    return {
      model,
      meta: {
        configId: credentials.id,
        provider: credentials.provider,
        modelId: credentials.modelId,
        baseUrl: credentials.baseUrl,
        reasoningEffort: credentials.reasoningEffort,
        contextWindow: credentials.contextWindow,
        reasoningParamKeys: Object.keys(reasoningParams).join(',') || null,
      },
    };
  }
}
