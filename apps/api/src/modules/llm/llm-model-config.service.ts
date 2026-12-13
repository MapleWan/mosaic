import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ErrorCode,
  isPrivateLlmBaseUrl,
  LLM_MODELS_PER_PROVIDER_LIMIT,
  LLM_PROVIDER_PRESETS,
  LlmReasoningEffortSchema,
  normalizeLlmBaseUrl,
  resolveLlmReasoningCapability,
  type CreateLlmModelConfigInput,
  type LlmModelConfigDto,
  type LlmModelConfigListDto,
  type LlmModelInfo,
  type LlmModelListDto,
  type LlmModelProbeInput,
  type LlmModelTestInput,
  type LlmModelTestResultDto,
  type LlmProvider,
  type LlmReasoningEffort,
  type UpdateLlmModelConfigInput,
  type Viewer,
} from '@maple/shared';
import {
  buildSecretHint,
  decryptSecret,
  encryptSecret,
  SecretBoxUnavailableError,
} from '../../common/crypto/secret-box.js';
import { selectProvidedFields } from '../../common/patch/provided-fields.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** 允许指向本机 / 内网地址的环境变量（本地自建模型场景，默认关闭） */
const ALLOW_PRIVATE_BASE_URL_ENV = 'LLM_ALLOW_PRIVATE_BASE_URL';

/** 拉取模型列表的超时与体量上限：上游不可信，不能让一个 GET 拖垮进程 */
const MODELS_TIMEOUT_MS = 10_000;
const MAX_MODELS_RESPONSE_BYTES = 1_000_000;
const MAX_MODEL_ITEMS = 500;

/** 测试请求：只发一句固定短 prompt，拿到能判断「能不能用」的最小信号 */
const TEST_TIMEOUT_MS = 30_000;
const MAX_TEST_RESPONSE_BYTES = 200_000;
const MAX_TEST_CONTENT_CHARS = 200;
const TEST_PROMPT = 'hi';
const TEST_MAX_TOKENS = 16;

/**
 * 查询投影：apiKeyCipher 只用于判断「是否已保存」，
 * 绝不进入 DTO、响应体与日志。
 */
const LLM_MODEL_CONFIG_SELECT = {
  id: true,
  provider: true,
  baseUrl: true,
  apiKeyCipher: true,
  apiKeyHint: true,
  modelId: true,
  displayName: true,
  contextWindow: true,
  reasoningEffort: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
} as const;

type LlmModelConfigRecord = Prisma.LlmModelConfigGetPayload<{
  select: typeof LLM_MODEL_CONFIG_SELECT;
}>;

/**
 * 运行期凭据：只在进程内从 Service 流向 SDK。
 * apiKey 是明文，调用方不得写日志、不得回显、不得存进任何持久化结构。
 */
export type ResolvedLlmCredentials = {
  id: string;
  provider: LlmProvider;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  reasoningEffort: LlmReasoningEffort;
  contextWindow: number;
};

/**
 * 用户级 LLM 模型配置。
 *
 * 安全约定：
 * - 所有读写都带 userId 过滤，查不到一律 404（不泄露他人配置是否存在）；
 * - API Key 只存 AES-256-GCM 密文，明文永不落库、永不回显、永不写日志；
 * - baseURL 会被服务端真实请求，必须挡住内网 / 链路本地地址（SSRF）；
 * - 供应商差异只体现在 LLM_PROVIDER_PRESETS，不在本文件散落判断。
 */
@Injectable()
export class LlmModelConfigService {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前用户的全部配置：默认项排最前，其次按最近更新 */
  async list(viewer: Viewer): Promise<LlmModelConfigListDto> {
    const items = await this.prisma.llmModelConfig.findMany({
      where: { userId: viewer.user!.id },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      select: LLM_MODEL_CONFIG_SELECT,
    });
    return { items: items.map((item) => this.toDto(item)) };
  }

  /**
   * 新增一个或多个模型：共享同一份供应商 + 地址 + Key，在同一个事务里落库。
   *
   * 同一供应商可以分多次新增（每次用另一个 Key），所以不做同名去重：
   * 同名模型只要 Key 不同就是两条独立配置。
   */
  async create(input: CreateLlmModelConfigInput, viewer: Viewer): Promise<LlmModelConfigListDto> {
    const userId = viewer.user!.id;

    const preset = LLM_PROVIDER_PRESETS[input.provider];
    const baseUrl = this.assertBaseUrlAllowed(normalizeLlmBaseUrl(input.baseUrl));

    const apiKey = input.apiKey ?? null;
    if (preset.apiKeyRequired && !apiKey) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: `${preset.label} 需要填写 API Key`,
      });
    }

    const apiKeyCipher = apiKey ? this.encryptApiKey(apiKey) : null;
    const apiKeyHint = apiKey ? buildSecretHint(apiKey) : null;

    await this.assertRoomForModels(userId, input.provider, input.models.length);

    const created = await this.prisma.$transaction(async (tx) => {
      // 每用户至多一条默认配置：先清掉旧默认，再写新的
      if (input.isDefault) {
        await tx.llmModelConfig.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      const rows: LlmModelConfigRecord[] = [];
      for (const [index, model] of input.models.entries()) {
        rows.push(
          await tx.llmModelConfig.create({
            data: {
              userId,
              provider: input.provider,
              baseUrl,
              apiKeyCipher,
              apiKeyHint,
              modelId: model.modelId,
              displayName: model.displayName,
              contextWindow: model.contextWindow,
              reasoningEffort: model.reasoningEffort,
              // 默认标记只落在本次的第一个模型上
              isDefault: input.isDefault && index === 0,
            },
            select: LLM_MODEL_CONFIG_SELECT,
          }),
        );
      }
      return rows;
    });

    return { items: created.map((row) => this.toDto(row)) };
  }

  /** 每个供应商最多保存 N 个模型：按供应商计数，不看地址与 Key */
  private async assertRoomForModels(
    userId: string,
    provider: LlmProvider,
    incoming: number,
  ): Promise<void> {
    const rows = await this.prisma.llmModelConfig.findMany({
      where: { userId },
      select: { provider: true },
    });
    const existing = rows.filter((row) => row.provider === provider).length;
    if (existing + incoming > LLM_MODELS_PER_PROVIDER_LIMIT) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: `${LLM_PROVIDER_PRESETS[provider].label} 最多保存 ${LLM_MODELS_PER_PROVIDER_LIMIT} 个模型（已保存 ${existing} 个）`,
      });
    }
  }

  /** PATCH 语义：只写显式提供的字段；一次只改一条，不波及同供应商下的其他模型 */
  async update(
    id: string,
    input: UpdateLlmModelConfigInput,
    viewer: Viewer,
  ): Promise<LlmModelConfigDto> {
    const userId = viewer.user!.id;
    const existing = await this.prisma.llmModelConfig.findFirst({
      where: { id, userId },
      select: LLM_MODEL_CONFIG_SELECT,
    });
    if (!existing) {
      throw this.notFound();
    }

    const patch = selectProvidedFields(input);
    const nextProvider = patch.provider ?? existing.provider;
    const preset = LLM_PROVIDER_PRESETS[nextProvider];

    const data: Prisma.LlmModelConfigUncheckedUpdateInput = {};
    if (patch.provider !== undefined) data.provider = patch.provider;
    if (patch.baseUrl !== undefined) {
      data.baseUrl = this.assertBaseUrlAllowed(normalizeLlmBaseUrl(patch.baseUrl));
    }
    if (patch.modelId !== undefined) data.modelId = patch.modelId;
    if (patch.displayName !== undefined) data.displayName = patch.displayName;
    if (patch.contextWindow !== undefined) data.contextWindow = patch.contextWindow;
    if (patch.reasoningEffort !== undefined) data.reasoningEffort = patch.reasoningEffort;
    if (patch.isDefault !== undefined) data.isDefault = patch.isDefault;

    // API Key 三态：未提供 = 保留；null = 清除；非空串 = 重新加密
    let hasApiKey = Boolean(existing.apiKeyCipher);
    if (patch.apiKey !== undefined) {
      if (patch.apiKey === null) {
        data.apiKeyCipher = null;
        data.apiKeyHint = null;
        hasApiKey = false;
      } else {
        data.apiKeyCipher = this.encryptApiKey(patch.apiKey);
        data.apiKeyHint = buildSecretHint(patch.apiKey);
        hasApiKey = true;
      }
    }

    // 切换到内置供应商后必须留有可用凭据
    if (preset.apiKeyRequired && !hasApiKey) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: `${preset.label} 需要填写 API Key`,
      });
    }

    // 换供应商会占用目标供应商的名额
    if (patch.provider !== undefined && patch.provider !== existing.provider) {
      await this.assertRoomForModels(userId, patch.provider, 1);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (patch.isDefault === true) {
        await tx.llmModelConfig.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.llmModelConfig.update({
        where: { id: existing.id },
        data,
        select: LLM_MODEL_CONFIG_SELECT,
      });
    });

    return this.toDto(updated);
  }

  async remove(id: string, viewer: Viewer): Promise<void> {
    const userId = viewer.user!.id;
    const existing = await this.prisma.llmModelConfig.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw this.notFound();
    }
    await this.prisma.llmModelConfig.delete({ where: { id: existing.id } });
  }

  /**
   * 代理拉取供应商的模型列表（GET {baseUrl}/models）。
   *
   * API Key 只在内存里用于这一次请求：不落库、不写日志、不回显。
   * 表单里改了地址或 Key 也能直接拉，不必先保存配置。
   */
  async probeModels(input: LlmModelProbeInput, viewer: Viewer): Promise<LlmModelListDto> {
    const userId = viewer.user!.id;
    const baseUrl = this.assertBaseUrlAllowed(normalizeLlmBaseUrl(input.baseUrl));

    const apiKey = await this.resolveApiKey(input.apiKey, input.configId, userId);
    if (!apiKey) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '请先填写 API Key 再拉取模型列表',
      });
    }

    return { items: await this.fetchUpstreamModels(baseUrl, apiKey) };
  }

  /**
   * 取本次请求要用的 API Key：现填的优先，其次回退到指定配置已保存的密文。
   * configId 指向他人配置一律 404，不泄露该 ID 是否存在。
   */
  private async resolveApiKey(
    apiKey: string | undefined,
    configId: string | undefined,
    userId: string,
  ): Promise<string> {
    const provided = apiKey?.trim() ?? '';
    if (provided) return provided;
    if (!configId) return '';

    const existing = await this.prisma.llmModelConfig.findFirst({
      where: { id: configId, userId },
      select: { apiKeyCipher: true },
    });
    if (!existing) {
      throw this.notFound();
    }
    return existing.apiKeyCipher ? this.decryptApiKey(existing.apiKeyCipher) : '';
  }

  /**
   * 测试模型：向上游发一次最小对话请求（POST {baseUrl}/chat/completions）。
   *
   * 目的是验证「地址 + Key + 模型名 + 思考参数」真的能跑通，而不是只看 /models 能不能拉到。
   * 上游失败（401 / 404 / 5xx / 超时 / 非 JSON）一律以 ok=false 返回，
   * 让界面能直接展示失败原因；入参非法（内网地址 / 缺 Key / 越权）才抛异常。
   */
  async testModel(input: LlmModelTestInput, viewer: Viewer): Promise<LlmModelTestResultDto> {
    const userId = viewer.user!.id;
    const baseUrl = this.assertBaseUrlAllowed(normalizeLlmBaseUrl(input.baseUrl));
    const modelId = input.modelId.trim();
    const effort = input.reasoningEffort ?? 'auto';

    const apiKey = await this.resolveApiKey(input.apiKey, input.configId, userId);
    const preset = LLM_PROVIDER_PRESETS[input.provider];
    if (preset.apiKeyRequired && !apiKey) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: `请先填写 ${preset.label} 的 API Key 再测试`,
      });
    }

    // 只下发该模型官方支持的档位：auto / none / 不支持的档位一律不带，避免上游直接 400
    const capability = resolveLlmReasoningCapability(input.provider, modelId);
    const sentReasoningEffort = capability.supportedLevels.includes(effort) ? effort : null;

    const body: Record<string, unknown> = {
      model: modelId,
      messages: [{ role: 'user', content: TEST_PROMPT }],
      max_tokens: TEST_MAX_TOKENS,
      stream: false,
    };
    if (sentReasoningEffort) body.reasoning_effort = sentReasoningEffort;

    const startedAt = Date.now();
    const fail = (status: number | null, message: string): LlmModelTestResultDto => ({
      ok: false,
      status,
      latencyMs: Date.now() - startedAt,
      message,
      model: null,
      content: null,
      finishReason: null,
      usage: null,
      sentReasoningEffort,
    });

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        // 禁止跟随重定向：301 跳到内网地址会绕过 assertBaseUrlAllowed
        redirect: 'error',
        signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      });
    } catch {
      return fail(null, '无法连接服务地址或请求超时');
    }

    let text: string;
    try {
      text = await response.text();
    } catch {
      return fail(response.status, '读取响应超时');
    }
    if (text.length > MAX_TEST_RESPONSE_BYTES) {
      return fail(response.status, '服务返回的响应过大');
    }
    if (!response.ok) {
      return fail(response.status, `服务返回 ${response.status}：${summarizeUpstreamError(text)}`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return fail(response.status, '服务返回的不是 JSON');
    }
    if (!isRecord(parsed)) {
      return fail(response.status, '服务返回的响应结构不符合 OpenAI 规范');
    }

    const firstChoice =
      Array.isArray(parsed.choices) && parsed.choices.length > 0 && isRecord(parsed.choices[0])
        ? parsed.choices[0]
        : null;
    const message = firstChoice && isRecord(firstChoice.message) ? firstChoice.message : null;
    const rawContent = message ? pickString(message.content) : pickString(firstChoice?.text);
    const usage = isRecord(parsed.usage) ? parsed.usage : null;

    return {
      ok: true,
      status: response.status,
      latencyMs: Date.now() - startedAt,
      message: null,
      model: pickString(parsed.model),
      content: rawContent ? truncate(rawContent, MAX_TEST_CONTENT_CHARS) : null,
      finishReason: pickString(firstChoice?.finish_reason),
      usage: usage
        ? {
            promptTokens: pickNonNegativeInt(usage.prompt_tokens),
            completionTokens: pickNonNegativeInt(usage.completion_tokens),
            totalTokens: pickNonNegativeInt(usage.total_tokens),
          }
        : null,
      sentReasoningEffort,
    };
  }

  /**
   * 供其他模块（当前是 agents）在运行期取一份可直接调用的凭据。
   *
   * 为什么不给它加 HTTP 端点：明文 Key 一旦能被接口读到，就等于把用户凭据变成了
   * 一个可跨站拉取的目标。所以它只作为服务间内部方法存在，返回值绝不进任何 DTO。
   *
   * 回落顺序刻意保守：显式指定 id → 用户的 isDefault 配置 → 503 引导去配置。
   * 不自动挑「最近更新的那一条」，否则用户改过默认项后行为会很难以解释。
   */
  async resolveRuntimeCredentials(
    userId: string,
    modelConfigId?: string,
  ): Promise<ResolvedLlmCredentials> {
    const select = LLM_MODEL_CONFIG_SELECT;

    let row: LlmModelConfigRecord | null = null;
    if (modelConfigId) {
      // 指向他人配置与指向不存在的配置同构返回 404，不泄露该 ID 是否存在
      row = await this.prisma.llmModelConfig.findFirst({ where: { id: modelConfigId, userId }, select });
      if (!row) throw this.notFound();
    } else {
      row = await this.prisma.llmModelConfig.findFirst({
        where: { userId, isDefault: true },
        select,
      });
    }

    if (!row) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: ErrorCode.AGENT_MODEL_UNAVAILABLE,
        message: '请先在「设置 → AI 模型」里保存一个模型配置，并设为默认。',
      });
    }

    const preset = LLM_PROVIDER_PRESETS[row.provider];
    const apiKey = row.apiKeyCipher ? this.decryptApiKey(row.apiKeyCipher) : '';
    if (preset.apiKeyRequired && !apiKey) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: ErrorCode.AGENT_MODEL_UNAVAILABLE,
        message: `模型「${row.displayName || row.modelId}」缺少 ${preset.label} 的 API Key，请在设置里补全`,
      });
    }

    return {
      id: row.id,
      provider: row.provider,
      // 运行期再校一次：保存时合法不代表现在仍合法（LLM_ALLOW_PRIVATE_BASE_URL 可能被关掉）
      baseUrl: this.assertBaseUrlAllowed(normalizeLlmBaseUrl(row.baseUrl)),
      apiKey,
      modelId: row.modelId,
      reasoningEffort: row.reasoningEffort,
      contextWindow: row.contextWindow,
    };
  }

  /**
   * 只读探测：这个用户当前能不能跑智能体。给 catalog 的可用性判定用。
   *
   * 不复用 `resolveRuntimeCredentials()` 再 try/catch：那个方法会把 API Key 解密一次，
   * 而一个「渲染能力清单」的 GET 不该触发解密，也不该把解密失败的真实原因吞成一个布尔值。
   * 判定口径与那边保持一致：配置存在 + 该供应商要求 Key 时 Key 已填。
   */
  async hasUsableChatModel(userId: string, modelConfigId?: string): Promise<boolean> {
    const row = await this.prisma.llmModelConfig.findFirst({
      where: modelConfigId ? { userId, id: modelConfigId } : { userId, isDefault: true },
      select: { provider: true, apiKeyCipher: true },
    });
    if (!row) {
      return false;
    }
    return !LLM_PROVIDER_PRESETS[row.provider].apiKeyRequired || Boolean(row.apiKeyCipher);
  }

  /** 上游模型列表请求：超时、重定向、超大体量都要挡住 */
  private async fetchUpstreamModels(baseUrl: string, apiKey: string): Promise<LlmModelInfo[]> {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        // 禁止跟随重定向：301 跳到内网地址会绕过 assertBaseUrlAllowed
        redirect: 'error',
        signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
      });
    } catch {
      throw this.upstreamError('拉取模型列表失败：无法连接服务地址或请求超时');
    }

    if (!response.ok) {
      throw this.upstreamError(
        `拉取模型列表失败：服务返回 ${response.status}，请检查 API Key 与服务地址`,
      );
    }

    let text: string;
    try {
      text = await response.text();
    } catch {
      throw this.upstreamError('拉取模型列表失败：读取响应超时');
    }
    if (text.length > MAX_MODELS_RESPONSE_BYTES) {
      throw this.upstreamError('拉取模型列表失败：服务返回的模型列表过大');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw this.upstreamError('拉取模型列表失败：服务返回的不是 JSON');
    }

    // 两种常见形态：OpenAI 标准的 { data: [...] }，以及部分网关直接返回裸数组
    const raw = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.data)
        ? parsed.data
        : null;
    if (!raw) {
      throw this.upstreamError('拉取模型列表失败：服务未返回 OpenAI 规范的模型列表');
    }

    return raw
      .slice(0, MAX_MODEL_ITEMS)
      .map(toModelInfo)
      .filter((item): item is LlmModelInfo => item !== null);
  }

  /** 解密失败分两种：服务端没配密钥（找管理员）与密文失效（请用户重填） */
  private decryptApiKey(cipher: string): string {
    try {
      return decryptSecret(cipher);
    } catch (error) {
      if (error instanceof SecretBoxUnavailableError) {
        throw new ServiceUnavailableException({
          statusCode: 503,
          code: ErrorCode.LLM_SECRET_UNAVAILABLE,
          message: '服务端未配置 LLM 配置加密密钥，无法读取已保存的 API Key，请联系管理员',
        });
      }
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: ErrorCode.LLM_SECRET_UNAVAILABLE,
        message: '已保存的 API Key 无法解密（加密密钥可能已轮换），请重新填写',
      });
    }
  }

  private upstreamError(message: string): BadGatewayException {
    return new BadGatewayException({
      statusCode: 502,
      code: ErrorCode.LLM_UPSTREAM_ERROR,
      message,
    });
  }

  /**
   * baseURL 会被服务端真实请求，默认拒绝本机 / 内网 / 链路本地地址；
   * 本地自建模型（Ollama 等）需显式打开 LLM_ALLOW_PRIVATE_BASE_URL。
   */
  private assertBaseUrlAllowed(baseUrl: string): string {
    if (this.allowPrivateBaseUrl()) return baseUrl;
    if (isPrivateLlmBaseUrl(baseUrl)) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '不允许使用本机或内网地址',
      });
    }
    return baseUrl;
  }

  private allowPrivateBaseUrl(): boolean {
    const raw = process.env[ALLOW_PRIVATE_BASE_URL_ENV]?.trim().toLowerCase();
    return raw === 'true' || raw === '1' || raw === 'yes';
  }

  /** 加密失败（服务端未配置主密钥）转成可读的 503 */
  private encryptApiKey(plaintext: string): string {
    try {
      return encryptSecret(plaintext);
    } catch (error) {
      if (error instanceof SecretBoxUnavailableError) {
        throw new ServiceUnavailableException({
          statusCode: 503,
          code: ErrorCode.LLM_SECRET_UNAVAILABLE,
          message: '服务端未配置 LLM 配置加密密钥，无法保存 API Key，请联系管理员',
        });
      }
      throw error;
    }
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '模型配置不存在',
    });
  }

  /** DTO 走显式字段白名单：结构上不存在 apiKey / apiKeyCipher */
  private toDto(row: LlmModelConfigRecord): LlmModelConfigDto {
    return {
      id: row.id,
      provider: row.provider,
      baseUrl: row.baseUrl,
      modelId: row.modelId,
      displayName: row.displayName,
      contextWindow: row.contextWindow,
      reasoningEffort: row.reasoningEffort,
      isDefault: row.isDefault,
      hasApiKey: Boolean(row.apiKeyCipher),
      apiKeyHint: row.apiKeyHint,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function pickString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function pickPositiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function pickNonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/**
 * 从上游错误体里抽一句人能看懂的原因。
 *
 * 各家格式不一：OpenAI 系是 { error: { message } }，也有直接 { message } 的；
 * 都不匹配就退回首段文本，绝不把整份响应体甩给前端。
 */
function summarizeUpstreamError(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) {
      const error = isRecord(parsed.error) ? parsed.error : null;
      const message = pickString(error?.message) ?? pickString(parsed.message) ?? pickString(error?.code);
      if (message) return truncate(message, MAX_TEST_CONTENT_CHARS);
    }
  } catch {
    // 不是 JSON：走下面的纯文本降级
  }
  const flattened = text.replace(/\s+/g, ' ').trim();
  return flattened ? truncate(flattened, MAX_TEST_CONTENT_CHARS) : '未知错误';
}

/** 只接受官方档位原值；auto / none 属于我们的控制位，不来自上游 */
function pickEffortLevel(value: unknown): LlmReasoningEffort | null {
  const parsed = LlmReasoningEffortSchema.safeParse(value);
  if (!parsed.success) return null;
  return parsed.data === 'auto' || parsed.data === 'none' ? null : parsed.data;
}

/**
 * 把上游的模型对象归一化成我们的 DTO。
 *
 * 各家返回体丰富度不一：DeepSeek 带 context_window / max_output_tokens / effort，
 * 其他家可能只有 OpenAI 标准的 id / owned_by，缺失一律 null，绝不猜。
 */
function toModelInfo(raw: unknown): LlmModelInfo | null {
  if (!isRecord(raw)) return null;
  const id = pickString(raw.id);
  if (!id) return null;

  const effort = isRecord(raw.effort) ? raw.effort : null;
  const supportedRaw = effort?.supported_levels ?? raw.supported_efforts;
  const supportedEfforts = Array.isArray(supportedRaw)
    ? supportedRaw
        .map(pickEffortLevel)
        .filter((level): level is LlmReasoningEffort => level !== null)
    : null;

  return {
    id,
    name: pickString(raw.name),
    ownedBy: pickString(raw.owned_by),
    contextWindow: pickPositiveInt(raw.context_window),
    maxOutputTokens: pickPositiveInt(raw.max_output_tokens),
    supportedEfforts: supportedEfforts && supportedEfforts.length > 0 ? supportedEfforts : null,
    defaultEffort: pickEffortLevel(effort?.default_level ?? raw.default_effort),
  };
}
