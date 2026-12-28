import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT,
  IMAGE_GEN_PROVIDER_ORDER,
  IMAGE_GEN_PROVIDER_PRESETS,
  ErrorCode,
  isMiniMaxH3ModelId,
  isPrivateLlmBaseUrl,
  normalizeLlmBaseUrl,
  type CreateImageGenModelConfigInput,
  type ImageGenModelConfigDto,
  type ImageGenModelConfigListDto,
  type ImageGenModelTestInput,
  type ImageGenModelTestResultDto,
  type ImageGenProvider,
  type UpdateImageGenModelConfigInput,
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
 * 允许指向本机 / 内网地址的环境变量（本地自建端点场景，默认关闭）。
 *
 * 与 LLM / embedding 共用同一个开关：三类模型通常指向同一套自建端点，
 * 分成多个变量只会让部署者多踩一个坑。
 */
const ALLOW_PRIVATE_BASE_URL_ENV = 'LLM_ALLOW_PRIVATE_BASE_URL';

/** 测试请求：真实生成一张图。生图比对话慢得多（排队 + 渲染），超时单独放宽 */
const TEST_TIMEOUT_MS = 120_000;
/** 只要 URL 形态的响应，正常体量很小；上限挡住异常 / 恶意上游 */
const MAX_TEST_RESPONSE_BYTES = 2_000_000;
const MAX_TEST_MESSAGE_CHARS = 200;
/** 固定测试提示词：短、无敏感内容，任何生图模型都能画 */
const TEST_PROMPT = '一只橘猫坐在洒满阳光的窗台上，温暖治愈的水彩插画风格';

/**
 * 查询投影：apiKeyCipher 只用于判断「是否已保存」，
 * 绝不进入 DTO、响应体与日志。
 */
const IMAGE_GEN_MODEL_CONFIG_SELECT = {
  id: true,
  provider: true,
  baseUrl: true,
  apiKeyCipher: true,
  apiKeyHint: true,
  modelId: true,
  displayName: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
} as const;

type ImageGenModelConfigRecord = Prisma.ImageGenModelConfigGetPayload<{
  select: typeof IMAGE_GEN_MODEL_CONFIG_SELECT;
}>;

/**
 * 服务端真实调用生图端点所需的最小凭据集（供未来的封面生成服务消费）。
 *
 * apiKey 是解密后的明文：绝不允许写日志、进响应体或传递给其它模块，
 * 因此本类型只在 llm 模块内部导出。
 */
export type ImageGenCredential = {
  baseUrl: string;
  modelId: string;
  apiKey: string;
};

/**
 * 用户级文生图模型配置。
 *
 * 安全约定（与 LLM / embedding 配置同一套）：
 * - 所有读写都带 userId 过滤，查不到一律 404（不泄露他人配置是否存在）；
 * - API Key 只存 AES-256-GCM 密文，明文永不落库、永不回显、永不写日志；
 * - baseURL 会被服务端真实请求，必须挡住内网 / 链路本地地址（SSRF）；
 * - 供应商差异只体现在 IMAGE_GEN_PROVIDER_PRESETS，不在本文件散落判断。
 *
 * 端点约定：MiniMax 双形态——image-01 系列走原生 {base}/image_generation，
 * H3 系列走 OpenAI 兼容 {base}/images/generations，按 Model ID 前缀自动选择。
 */
@Injectable()
export class ImageGenModelConfigService {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前用户的全部配置：默认项排最前，其次按最近更新 */
  async list(viewer: Viewer): Promise<ImageGenModelConfigListDto> {
    const items = await this.prisma.imageGenModelConfig.findMany({
      where: { userId: viewer.user!.id },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      select: IMAGE_GEN_MODEL_CONFIG_SELECT,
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
    input: CreateImageGenModelConfigInput,
    viewer: Viewer,
  ): Promise<ImageGenModelConfigListDto> {
    const userId = viewer.user!.id;

    const provider = this.assertProviderSupported(input.provider);
    const preset = IMAGE_GEN_PROVIDER_PRESETS[provider];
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
        await tx.imageGenModelConfig.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      const rows: ImageGenModelConfigRecord[] = [];
      for (const [index, model] of input.models.entries()) {
        rows.push(
          await tx.imageGenModelConfig.create({
            data: {
              userId,
              provider,
              baseUrl,
              apiKeyCipher,
              apiKeyHint,
              modelId: model.modelId,
              displayName: model.displayName,
              // 默认标记只落在本次的第一个模型上
              isDefault: input.isDefault && index === 0,
            },
            select: IMAGE_GEN_MODEL_CONFIG_SELECT,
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
    provider: ImageGenProvider,
    incoming: number,
  ): Promise<void> {
    const rows = await this.prisma.imageGenModelConfig.findMany({
      where: { userId },
      select: { provider: true },
    });
    const existing = rows.filter((row) => row.provider === provider).length;
    if (existing + incoming > IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: `${IMAGE_GEN_PROVIDER_PRESETS[provider].label} 最多保存 ${IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT} 个模型（已保存 ${existing} 个）`,
      });
    }
  }

  /** PATCH 语义：只写显式提供的字段；一次只改一条，不波及同供应商下的其他模型 */
  async update(
    id: string,
    input: UpdateImageGenModelConfigInput,
    viewer: Viewer,
  ): Promise<ImageGenModelConfigDto> {
    const userId = viewer.user!.id;
    const existing = await this.prisma.imageGenModelConfig.findFirst({
      where: { id, userId },
      select: IMAGE_GEN_MODEL_CONFIG_SELECT,
    });
    if (!existing) {
      throw this.notFound();
    }

    const patch = selectProvidedFields(input);
    // 库里的历史行若来自已下线的供应商，这里直接拒绝而不是静默改写
    const nextProvider = this.assertProviderSupported(patch.provider ?? existing.provider);
    const preset = IMAGE_GEN_PROVIDER_PRESETS[nextProvider];

    const data: Prisma.ImageGenModelConfigUncheckedUpdateInput = {};
    if (patch.provider !== undefined) data.provider = patch.provider;
    if (patch.baseUrl !== undefined) {
      data.baseUrl = this.assertBaseUrlAllowed(normalizeLlmBaseUrl(patch.baseUrl));
    }
    if (patch.modelId !== undefined) data.modelId = patch.modelId;
    if (patch.displayName !== undefined) data.displayName = patch.displayName;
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

    const updated = await this.prisma.$transaction(async (tx) => {
      if (patch.isDefault === true) {
        await tx.imageGenModelConfig.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.imageGenModelConfig.update({
        where: { id: existing.id },
        data,
        select: IMAGE_GEN_MODEL_CONFIG_SELECT,
      });
    });

    return this.toDto(updated);
  }

  async remove(id: string, viewer: Viewer): Promise<void> {
    const userId = viewer.user!.id;
    const existing = await this.prisma.imageGenModelConfig.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw this.notFound();
    }
    await this.prisma.imageGenModelConfig.delete({ where: { id: existing.id } });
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

    const existing = await this.prisma.imageGenModelConfig.findFirst({
      where: { id: configId, userId },
      select: { apiKeyCipher: true },
    });
    if (!existing) {
      throw this.notFound();
    }
    return existing.apiKeyCipher ? this.decryptApiKey(existing.apiKeyCipher) : '';
  }

  /**
   * 测试模型：向上游真实生成一张图，验证「地址 + Key + 模型名」真的能跑通。
   *
   * 会消耗一次生图额度（image-01 约 0.025 元/张），界面已明示。
   * 上游失败（401 / 402 余额不足 / 5xx / 超时 / 非 JSON / base_resp 非 0）一律以
   * ok=false 返回，让界面能直接展示失败原因；入参非法（内网地址 / 缺 Key / 越权）才抛异常。
   *
   * 端点按 Model ID 自动选择：H3 系列走 OpenAI 兼容 /images/generations，
   * 其余走原生 /image_generation；两者都只要 URL 形态，不回传 base64 大图。
   */
  async testModel(
    input: ImageGenModelTestInput,
    viewer: Viewer,
  ): Promise<ImageGenModelTestResultDto> {
    const userId = viewer.user!.id;
    const baseUrl = this.assertBaseUrlAllowed(normalizeLlmBaseUrl(input.baseUrl));
    const modelId = input.modelId.trim();

    const apiKey = await this.resolveApiKey(input.apiKey, input.configId, userId);
    const preset = IMAGE_GEN_PROVIDER_PRESETS[this.assertProviderSupported(input.provider)];
    if (preset.apiKeyRequired && !apiKey) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: `请先填写 ${preset.label} 的 API Key 再测试`,
      });
    }

    const isH3 = isMiniMaxH3ModelId(modelId);
    const path = isH3 ? '/images/generations' : '/image_generation';
    const body = isH3
      ? { model: modelId, prompt: TEST_PROMPT, size: '1024x1024', n: 1, response_format: 'url' }
      : {
          model: modelId,
          prompt: TEST_PROMPT,
          aspect_ratio: '1:1',
          n: 1,
          response_format: 'url',
        };

    const startedAt = Date.now();
    const fail = (status: number | null, message: string): ImageGenModelTestResultDto => ({
      ok: false,
      status,
      latencyMs: Date.now() - startedAt,
      message,
      model: null,
      imageUrl: null,
    });

    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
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
      return fail(null, '无法连接服务地址或请求超时（生图可能需要较长时间）');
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
      return fail(response.status, '服务返回的响应结构不符合预期');
    }

    // MiniMax 原生端点：HTTP 200 也可能带业务错误（base_resp.status_code !== 0）
    const baseResp = isRecord(parsed.base_resp) ? parsed.base_resp : null;
    if (baseResp && typeof baseResp.status_code === 'number' && baseResp.status_code !== 0) {
      const reason = pickString(baseResp.status_msg) ?? `错误码 ${baseResp.status_code}`;
      return fail(response.status, `服务返回错误：${truncate(reason, MAX_TEST_MESSAGE_CHARS)}`);
    }

    // 两种形态：原生 { data: { image_urls: [...] } }；OpenAI 兼容 { data: [{ url | b64_json }] }
    const data = parsed.data;
    const nativeUrls = isRecord(data) && Array.isArray(data.image_urls) ? data.image_urls : null;
    const firstItem =
      Array.isArray(data) && data.length > 0 && isRecord(data[0]) ? data[0] : null;
    const imageUrl =
      pickString(nativeUrls?.[0]) ?? pickString(firstItem?.url);
    const hasB64 = typeof firstItem?.b64_json === 'string' && firstItem.b64_json.length > 0;
    if (!imageUrl && !hasB64) {
      return fail(response.status, '服务返回的响应里没有图片数据');
    }

    return {
      ok: true,
      status: response.status,
      latencyMs: Date.now() - startedAt,
      message: null,
      model: pickString(parsed.model),
      // 只回 base64 时没有可预览链接，但「能出图」这个结论已经成立
      imageUrl,
    };
  }

  /**
   * 解析「服务端真实调用」要用的凭据（供未来的封面生成服务使用）：
   * isDefault 优先，无默认取最近更新的一条。
   *
   * 与 list / toDto 不同，这里会解密出明文 Key，所以只对内（llm 模块导出）不对外。
   * 无配置 / 无 Key / 解密失败（主密钥缺失或轮换）一律返回 null：
   * 生成链路的默认姿态是降级提示，而不是把业务写操作拖进 5xx。
   */
  async resolveForUse(userId: string): Promise<ImageGenCredential | null> {
    const row = await this.prisma.imageGenModelConfig.findFirst({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      select: IMAGE_GEN_MODEL_CONFIG_SELECT,
    });
    if (!row?.apiKeyCipher) return null;
    try {
      return {
        baseUrl: row.baseUrl,
        modelId: row.modelId,
        apiKey: this.decryptApiKey(row.apiKeyCipher),
      };
    } catch {
      return null;
    }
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

  /**
   * 供应商白名单：目前只开放 MiniMax。
   *
   * 契约层已经把枚举收窄，这里是服务层兜底：防止绕过校验管道的内部调用，
   * 也避免库里残留的已下线供应商行在读预设时变成 500。
   */
  private assertProviderSupported(provider: string): ImageGenProvider {
    if (!(IMAGE_GEN_PROVIDER_ORDER as readonly string[]).includes(provider)) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '当前仅支持 MiniMax 文生图模型',
      });
    }
    return provider as ImageGenProvider;
  }

  /**
   * baseURL 会被服务端真实请求，默认拒绝本机 / 内网 / 链路本地地址；
   * 本地自建端点需显式打开 LLM_ALLOW_PRIVATE_BASE_URL。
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
  private toDto(row: ImageGenModelConfigRecord): ImageGenModelConfigDto {
    return {
      id: row.id,
      // 写入路径已被 assertProviderSupported 拦住，库里不会有非 MiniMax 的行；
      // 列类型仍是 LlmProvider（与对话模型共用枚举），这里收窄成契约里的单一供应商
      provider: row.provider as ImageGenProvider,
      baseUrl: row.baseUrl,
      modelId: row.modelId,
      displayName: row.displayName,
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

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/**
 * 从上游错误体里抽一句人能看懂的原因。
 *
 * 各家格式不一：OpenAI 系是 { error: { message } }，MiniMax 原生是 { base_resp: { status_msg } }，
 * 也有直接 { message } 的；都不匹配就退回首段文本，绝不把整份响应体甩给前端。
 */
function summarizeUpstreamError(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) {
      const error = isRecord(parsed.error) ? parsed.error : null;
      const baseResp = isRecord(parsed.base_resp) ? parsed.base_resp : null;
      const message =
        pickString(error?.message) ??
        pickString(baseResp?.status_msg) ??
        pickString(parsed.message) ??
        pickString(error?.code);
      if (message) return truncate(message, MAX_TEST_MESSAGE_CHARS);
    }
  } catch {
    // 不是 JSON：走下面的纯文本降级
  }
  const flattened = text.replace(/\s+/g, ' ').trim();
  return flattened ? truncate(flattened, MAX_TEST_MESSAGE_CHARS) : '未知错误';
}