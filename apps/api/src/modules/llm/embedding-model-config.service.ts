import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  EMBEDDING_MODELS_PER_PROVIDER_LIMIT,
  EMBEDDING_PROVIDER_ORDER,
  EMBEDDING_PROVIDER_PRESETS,
  ErrorCode,
  isLikelyEmbeddingModelId,
  isPrivateLlmBaseUrl,
  normalizeLlmBaseUrl,
  type CreateEmbeddingModelConfigInput,
  type EmbeddingModelConfigDto,
  type EmbeddingModelConfigListDto,
  type EmbeddingModelInfo,
  type EmbeddingModelListDto,
  type EmbeddingModelProbeInput,
  type EmbeddingModelTestInput,
  type EmbeddingModelTestResultDto,
  type EmbeddingProvider,
  type UpdateEmbeddingModelConfigInput,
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

/**
 * 允许指向本机 / 内网地址的环境变量（本地自建模型场景，默认关闭）。
 *
 * 与 LLM 共用同一个开关：embedding 与对话模型通常指向同一套自建端点，
 * 分成两个变量只会让部署者多踩一个坑。
 */
const ALLOW_PRIVATE_BASE_URL_ENV = 'LLM_ALLOW_PRIVATE_BASE_URL';

/** 拉取模型列表的超时与体量上限：上游不可信，不能让一个 GET 拖垮进程 */
const MODELS_TIMEOUT_MS = 10_000;
const MAX_MODELS_RESPONSE_BYTES = 1_000_000;
const MAX_MODEL_ITEMS = 500;

/** 测试请求：只向量化一句固定短文本，拿到能判断「能不能用」的最小信号 */
const TEST_TIMEOUT_MS = 30_000;
/** 向量响应体比对话大得多（3072 维 float 约数十 KB），上限单独放宽 */
const MAX_TEST_RESPONSE_BYTES = 2_000_000;
const MAX_TEST_MESSAGE_CHARS = 200;
const MAX_VECTOR_PREVIEW = 8;
const TEST_TEXT = 'Mosaic embedding 连通性测试';

/**
 * 查询投影：apiKeyCipher 只用于判断「是否已保存」，
 * 绝不进入 DTO、响应体与日志。
 */
const EMBEDDING_MODEL_CONFIG_SELECT = {
  id: true,
  provider: true,
  baseUrl: true,
  apiKeyCipher: true,
  apiKeyHint: true,
  modelId: true,
  displayName: true,
  dimensions: true,
  maxInputTokens: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
} as const;

type EmbeddingModelConfigRecord = Prisma.EmbeddingModelConfigGetPayload<{
  select: typeof EMBEDDING_MODEL_CONFIG_SELECT;
}>;

/**
 * 服务端真实调用 embedding 端点所需的最小凭据集（仅供 EmbeddingClient 消费）。
 *
 * apiKey 是解密后的明文：绝不允许写日志、进响应体或传递给其它模块，
 * 因此本类型只在 llm 模块内部导出，Knowledge 模块只拿 EmbeddingClient 的结果。
 */
export type EmbeddingCredential = {
  baseUrl: string;
  modelId: string;
  apiKey: string;
  dimensions: number;
  maxInputTokens: number;
};

/**
 * 用户级 embedding（向量）模型配置。
 *
 * 安全约定（与 LLM 配置同一套）：
 * - 所有读写都带 userId 过滤，查不到一律 404（不泄露他人配置是否存在）；
 * - API Key 只存 AES-256-GCM 密文，明文永不落库、永不回显、永不写日志；
 * - baseURL 会被服务端真实请求，必须挡住内网 / 链路本地地址（SSRF）；
 * - 供应商差异只体现在 EMBEDDING_PROVIDER_PRESETS，不在本文件散落判断。
 *
 * 维度约定：dimensions 只做记录与比对，服务端绝不下发 `dimensions` 请求参数——
 * 多数上游不接受该参数，静默下发只会换来一个 400。
 */
@Injectable()
export class EmbeddingModelConfigService {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前用户的全部配置：默认项排最前，其次按最近更新 */
  async list(viewer: Viewer): Promise<EmbeddingModelConfigListDto> {
    const items = await this.prisma.embeddingModelConfig.findMany({
      where: { userId: viewer.user!.id },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      select: EMBEDDING_MODEL_CONFIG_SELECT,
    });
    return { items: items.map((item) => this.toDto(item)) };
  }

  /**
   * 新增一个或多个模型：共享同一份供应商 + 地址 + Key，在同一个事务里落库。
   *
   * 同一供应商可以分多次新增（每次用另一个 Key），所以不做同名去重：
   * 同名模型只要 Key 不同就是两条独立配置。
   */
  async create(
    input: CreateEmbeddingModelConfigInput,
    viewer: Viewer,
  ): Promise<EmbeddingModelConfigListDto> {
    const userId = viewer.user!.id;

    const provider = this.assertProviderSupported(input.provider);
    const preset = EMBEDDING_PROVIDER_PRESETS[provider];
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

    await this.assertRoomForModels(userId, provider, input.models.length);

    const created = await this.prisma.$transaction(async (tx) => {
      // 每用户至多一条默认配置：先清掉旧默认，再写新的
      if (input.isDefault) {
        await tx.embeddingModelConfig.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      const rows: EmbeddingModelConfigRecord[] = [];
      for (const [index, model] of input.models.entries()) {
        rows.push(
          await tx.embeddingModelConfig.create({
            data: {
              userId,
              provider,
              baseUrl,
              apiKeyCipher,
              apiKeyHint,
              modelId: model.modelId,
              displayName: model.displayName,
              dimensions: model.dimensions,
              maxInputTokens: model.maxInputTokens,
              // 默认标记只落在本次的第一个模型上
              isDefault: input.isDefault && index === 0,
            },
            select: EMBEDDING_MODEL_CONFIG_SELECT,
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
    provider: EmbeddingProvider,
    incoming: number,
  ): Promise<void> {
    const rows = await this.prisma.embeddingModelConfig.findMany({
      where: { userId },
      select: { provider: true },
    });
    const existing = rows.filter((row) => row.provider === provider).length;
    if (existing + incoming > EMBEDDING_MODELS_PER_PROVIDER_LIMIT) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: `${EMBEDDING_PROVIDER_PRESETS[provider].label} 最多保存 ${EMBEDDING_MODELS_PER_PROVIDER_LIMIT} 个模型（已保存 ${existing} 个）`,
      });
    }
  }

  /** PATCH 语义：只写显式提供的字段；一次只改一条，不波及同供应商下的其他模型 */
  async update(
    id: string,
    input: UpdateEmbeddingModelConfigInput,
    viewer: Viewer,
  ): Promise<EmbeddingModelConfigDto> {
    const userId = viewer.user!.id;
    const existing = await this.prisma.embeddingModelConfig.findFirst({
      where: { id, userId },
      select: EMBEDDING_MODEL_CONFIG_SELECT,
    });
    if (!existing) {
      throw this.notFound();
    }

    const patch = selectProvidedFields(input);
    // 库里的历史行若来自已下线的供应商，这里直接拒绝而不是静默改写
    const nextProvider = this.assertProviderSupported(patch.provider ?? existing.provider);
    const preset = EMBEDDING_PROVIDER_PRESETS[nextProvider];

    const data: Prisma.EmbeddingModelConfigUncheckedUpdateInput = {};
    if (patch.provider !== undefined) data.provider = patch.provider;
    if (patch.baseUrl !== undefined) {
      data.baseUrl = this.assertBaseUrlAllowed(normalizeLlmBaseUrl(patch.baseUrl));
    }
    if (patch.modelId !== undefined) data.modelId = patch.modelId;
    if (patch.displayName !== undefined) data.displayName = patch.displayName;
    if (patch.dimensions !== undefined) data.dimensions = patch.dimensions;
    if (patch.maxInputTokens !== undefined) data.maxInputTokens = patch.maxInputTokens;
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

    // 只有一个受支持的供应商，不存在「换供应商占名额」的情况

    const updated = await this.prisma.$transaction(async (tx) => {
      if (patch.isDefault === true) {
        await tx.embeddingModelConfig.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.embeddingModelConfig.update({
        where: { id: existing.id },
        data,
        select: EMBEDDING_MODEL_CONFIG_SELECT,
      });
    });

    return this.toDto(updated);
  }

  async remove(id: string, viewer: Viewer): Promise<void> {
    const userId = viewer.user!.id;
    const existing = await this.prisma.embeddingModelConfig.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw this.notFound();
    }
    await this.prisma.embeddingModelConfig.delete({ where: { id: existing.id } });
  }

  /**
   * 代理拉取供应商的模型列表（GET {baseUrl}/models）。
   *
   * API Key 只在内存里用于这一次请求：不落库、不写日志、不回显。
   * 表单里改了地址或 Key 也能直接拉，不必先保存配置。
   */
  async probeModels(input: EmbeddingModelProbeInput, viewer: Viewer): Promise<EmbeddingModelListDto> {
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

    const existing = await this.prisma.embeddingModelConfig.findFirst({
      where: { id: configId, userId },
      select: { apiKeyCipher: true },
    });
    if (!existing) {
      throw this.notFound();
    }
    return existing.apiKeyCipher ? this.decryptApiKey(existing.apiKeyCipher) : '';
  }

  /**
   * 测试模型：向上游发一次最小向量化请求（POST {baseUrl}/embeddings）。
   *
   * 目的是验证「地址 + Key + 模型名」真的能跑通，并拿到上游实际返回的向量维度。
   * 上游失败（401 / 404 / 5xx / 超时 / 非 JSON）一律以 ok=false 返回，
   * 让界面能直接展示失败原因；入参非法（内网地址 / 缺 Key / 越权）才抛异常。
   *
   * 配置里声明的 dimensions 只用于比对：与实际维度不一致时返回 dimensionMismatch=true，
   * 不阻断保存——维度最终以模型为准，用户自行决定要不要改配置。
   */
  async testModel(
    input: EmbeddingModelTestInput,
    viewer: Viewer,
  ): Promise<EmbeddingModelTestResultDto> {
    const userId = viewer.user!.id;
    const baseUrl = this.assertBaseUrlAllowed(normalizeLlmBaseUrl(input.baseUrl));
    const modelId = input.modelId.trim();
    const declaredDimensions = input.dimensions ?? null;

    const apiKey = await this.resolveApiKey(input.apiKey, input.configId, userId);
    const preset = EMBEDDING_PROVIDER_PRESETS[this.assertProviderSupported(input.provider)];
    if (preset.apiKeyRequired && !apiKey) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: `请先填写 ${preset.label} 的 API Key 再测试`,
      });
    }

    const startedAt = Date.now();
    const fail = (status: number | null, message: string): EmbeddingModelTestResultDto => ({
      ok: false,
      status,
      latencyMs: Date.now() - startedAt,
      message,
      model: null,
      dimensions: null,
      dimensionMismatch: false,
      vectorPreview: null,
      usage: null,
    });

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        // 刻意不下发 dimensions：多数上游不接受该参数
        body: JSON.stringify({ model: modelId, input: TEST_TEXT }),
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

    const firstItem =
      Array.isArray(parsed.data) && parsed.data.length > 0 && isRecord(parsed.data[0])
        ? parsed.data[0]
        : null;
    const embedding = firstItem && Array.isArray(firstItem.embedding) ? firstItem.embedding : null;
    if (!embedding || embedding.length === 0) {
      return fail(response.status, '服务返回的响应里没有向量数据');
    }
    if (!embedding.every(isFiniteNumber)) {
      return fail(response.status, '服务返回的向量包含非数值');
    }

    const dimensions = embedding.length;
    const usage = isRecord(parsed.usage) ? parsed.usage : null;

    return {
      ok: true,
      status: response.status,
      latencyMs: Date.now() - startedAt,
      message: null,
      model: pickString(parsed.model) ?? pickString(firstItem?.model),
      dimensions,
      dimensionMismatch: declaredDimensions !== null && declaredDimensions !== dimensions,
      vectorPreview: embedding.slice(0, MAX_VECTOR_PREVIEW),
      usage: usage
        ? {
            promptTokens: pickNonNegativeInt(usage.prompt_tokens),
            totalTokens: pickNonNegativeInt(usage.total_tokens),
          }
        : null,
    };
  }

  /**
   * 解析「服务端真实调用」要用的凭据（供 EmbeddingClient 使用）：
   * isDefault 优先，无默认取最近更新的一条。
   *
   * 与 list / toDto 不同，这里会解密出明文 Key，所以只对内（llm 模块导出给
   * EmbeddingClient）不对外。无配置 / 无 Key / 解密失败（主密钥缺失或轮换）
   * 一律返回 null：索引链路的默认姿态是降级 no-op，而不是把业务写操作拖进 5xx。
   */
  async resolveForUse(userId: string): Promise<EmbeddingCredential | null> {
    const row = await this.prisma.embeddingModelConfig.findFirst({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      select: EMBEDDING_MODEL_CONFIG_SELECT,
    });
    if (!row?.apiKeyCipher) return null;
    try {
      return {
        baseUrl: row.baseUrl,
        modelId: row.modelId,
        apiKey: this.decryptApiKey(row.apiKeyCipher),
        dimensions: row.dimensions,
        maxInputTokens: row.maxInputTokens,
      };
    } catch {
      return null;
    }
  }

  /** 上游模型列表请求：超时、重定向、超大体量都要挡住 */
  private async fetchUpstreamModels(
    baseUrl: string,
    apiKey: string,
  ): Promise<EmbeddingModelInfo[]> {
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
      .map(toEmbeddingModelInfo)
      .filter((item): item is EmbeddingModelInfo => item !== null);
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
   * 供应商白名单：目前只开放千问云。
   *
   * 契约层已经把枚举收窄，这里是服务层兜底：防止绕过校验管道的内部调用，
   * 也避免库里残留的已下线供应商行在读预设时变成 500。
   */
  private assertProviderSupported(provider: string): EmbeddingProvider {
    if (!(EMBEDDING_PROVIDER_ORDER as readonly string[]).includes(provider)) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '当前仅支持千问云向量模型',
      });
    }
    return provider as EmbeddingProvider;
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
  private toDto(row: EmbeddingModelConfigRecord): EmbeddingModelConfigDto {
    return {
      id: row.id,
      // 写入路径已被 assertProviderSupported 拦住，库里不会有非千问的行；
      // 列类型仍是 LlmProvider（与对话模型共用枚举），这里收窄成契约里的单一供应商
      provider: row.provider as EmbeddingProvider,
      baseUrl: row.baseUrl,
      modelId: row.modelId,
      displayName: row.displayName,
      dimensions: row.dimensions,
      maxInputTokens: row.maxInputTokens,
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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function pickString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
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
      const message =
        pickString(error?.message) ?? pickString(parsed.message) ?? pickString(error?.code);
      if (message) return truncate(message, MAX_TEST_MESSAGE_CHARS);
    }
  } catch {
    // 不是 JSON：走下面的纯文本降级
  }
  const flattened = text.replace(/\s+/g, ' ').trim();
  return flattened ? truncate(flattened, MAX_TEST_MESSAGE_CHARS) : '未知错误';
}

/**
 * 把上游的模型对象归一化成我们的 DTO。
 *
 * 上游 /models 基本不会返回向量维度，所以这里只给 id / name / owned_by，
 * 外加一个「看起来像不像向量模型」的提示位，维度一律以测试结果为准。
 */
function toEmbeddingModelInfo(raw: unknown): EmbeddingModelInfo | null {
  if (!isRecord(raw)) return null;
  const id = pickString(raw.id);
  if (!id) return null;

  return {
    id,
    name: pickString(raw.name),
    ownedBy: pickString(raw.owned_by),
    looksLikeEmbedding: isLikelyEmbeddingModelId(id),
  };
}
