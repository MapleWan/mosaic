import { z } from 'zod';
import { LLM_PROVIDER_PRESETS, LlmBaseUrlSchema } from './llm.js';

/**
 * 用户级 embedding（向量）模型配置契约。
 *
 * 一条配置 = 供应商 + 端点(baseURL) + 凭据(API Key) + 模型(Model ID) + 向量维度 + 单条输入上限，
 * 归属单个用户。供应商目前只开放千问云（OpenAI 兼容模式），预设与提示文案在本文件单独声明。
 *
 * 本文件只放契约与纯函数，不依赖 Prisma、数据库或 HTTP 客户端。
 */

/**
 * embedding 供应商：目前只开放千问云。
 *
 * 刻意不直接复用 LlmProviderSchema：对话模型可以接多家，向量模型只用千问。
 * 之后要放开时在这里加成员，并同步 EMBEDDING_PROVIDER_PRESETS 与 EMBEDDING_PROVIDER_ORDER；
 * 数据库列仍是 LlmProvider 枚举，无需为此单独迁移。
 */
export const EmbeddingProviderSchema = z.enum(['qianwen']);
export type EmbeddingProvider = z.infer<typeof EmbeddingProviderSchema>;

export type EmbeddingProviderPreset = {
  /** 界面展示名（与 LLM 保持同一来源，避免两处漂移） */
  label: string;
  /** 默认基地址；null 表示必须手填 */
  defaultBaseUrl: string | null;
  /** 是否必须提供 API Key */
  apiKeyRequired: boolean;
  /** 界面提示：说明维度怎么定、什么时候该用测试验证 */
  hint: string;
};

/**
 * 供应商预设：label / defaultBaseUrl / apiKeyRequired 直接沿用 LLM 预设，
 * 这里只补 embedding 特有的提示文案。
 */
export const EMBEDDING_PROVIDER_PRESETS = {
  qianwen: {
    ...LLM_PROVIDER_PRESETS.qianwen,
    hint: '兼容模式提供 text-embedding 系列模型；维度随模型而变，保存后用「测试」核对实际返回的维度。',
  },
} satisfies Record<EmbeddingProvider, EmbeddingProviderPreset>;

/** 供应商展示顺序（前端固定顺序） */
export const EMBEDDING_PROVIDER_ORDER: readonly EmbeddingProvider[] = ['qianwen'];

/**
 * 单个用户在同一供应商下最多可保存的模型数量。
 *
 * 与 LLM 同口径：同一供应商可以分多次新增、每次用不同的 API Key，限额按「供应商」计。
 */
export const EMBEDDING_MODELS_PER_PROVIDER_LIMIT = 10;

/** 向量维度上下限：维度由模型决定，配置里如实记录，不做固定值约束 */
export const EMBEDDING_DIMENSIONS_MIN = 1;
export const EMBEDDING_DIMENSIONS_MAX = 8192;

/** 单条输入的 token 上限上下限：用于向量化前截断，避免超出模型窗口 */
export const EMBEDDING_MAX_INPUT_TOKENS_MIN = 1;
export const EMBEDDING_MAX_INPUT_TOKENS_MAX = 1_000_000;

/** Model ID：各厂商常见形态（text-embedding-v3、bge-m3、nomic-embed-text…） */
const EMBEDDING_MODEL_ID_PATTERN = /^[A-Za-z0-9._:\-/]+$/;

/**
 * 配置字段基座：刻意不带任何 .default()。
 * 更新 schema 从本基座 .partial() 派生，避免 zod v4 下 .partial() 不剥离 .default()
 * 导致「未提交的字段被默认值覆盖」。
 */
const EmbeddingModelConfigFieldsBase = z.object({
  provider: EmbeddingProviderSchema,
  // 与 LLM 同一套 baseURL 校验：只接受基地址，且禁止以 /embeddings 等请求路径结尾
  baseUrl: LlmBaseUrlSchema,
  modelId: z
    .string()
    .trim()
    .min(1, '请填写 Model ID')
    .max(120, 'Model ID 最多 120 个字符')
    .regex(EMBEDDING_MODEL_ID_PATTERN, 'Model ID 仅允许字母、数字与 . _ : - /'),
  displayName: z
    .string()
    .trim()
    .min(1, '请填写显示名')
    .max(80, '显示名最多 80 个字符'),
  /** 模型输出向量维度：如实记录，测试时与上游实际返回的维度比对 */
  dimensions: z
    .number()
    .int('向量维度必须是整数')
    .min(EMBEDDING_DIMENSIONS_MIN, `向量维度至少 ${EMBEDDING_DIMENSIONS_MIN}`)
    .max(EMBEDDING_DIMENSIONS_MAX, `向量维度最多 ${EMBEDDING_DIMENSIONS_MAX}`),
  /** 单条输入的 token 上限：向量化前按此截断 */
  maxInputTokens: z
    .number()
    .int('最大输入 token 必须是整数')
    .min(EMBEDDING_MAX_INPUT_TOKENS_MIN, '最大输入 token 至少 1')
    .max(EMBEDDING_MAX_INPUT_TOKENS_MAX, '最大输入 token 最多 100 万'),
  isDefault: z.boolean(),
  /**
   * API Key 三态：
   * - undefined = 未提供（创建时表示不填，编辑时表示保留原值）
   * - null = 显式清除
   * - 非空串 = 更新
   * 空串会被 min(1) 拒绝（400），避免「没填」被当成「清除」。
   */
  apiKey: z
    .string()
    .trim()
    .min(1, 'API Key 不能为空')
    .max(512, 'API Key 最多 512 个字符')
    .nullable(),
});

/** 一次新增里的单个模型：共享外层的供应商 / 地址 / Key，只有模型自身的参数 */
const EmbeddingModelDraftSchema = z.object({
  modelId: EmbeddingModelConfigFieldsBase.shape.modelId,
  displayName: EmbeddingModelConfigFieldsBase.shape.displayName,
  dimensions: EmbeddingModelConfigFieldsBase.shape.dimensions,
  maxInputTokens: EmbeddingModelConfigFieldsBase.shape.maxInputTokens,
});

/**
 * 新增模型：一次提交可以带一个或多个模型，共享同一份供应商 + 地址 + API Key。
 *
 * 同一供应商可以分多次新增（每次用另一个 Key），所以这里不要求也不提供「复用已保存凭据」：
 * 千问云必须带 Key。
 *
 * isDefault 只作用在本次的第一个模型上：每用户至多一条默认配置。
 */
export const CreateEmbeddingModelConfigInputSchema = z
  .object({
    provider: EmbeddingProviderSchema,
    baseUrl: LlmBaseUrlSchema,
    apiKey: EmbeddingModelConfigFieldsBase.shape.apiKey.optional(),
    models: z
      .array(EmbeddingModelDraftSchema)
      .min(1, '请至少选择一个模型')
      .max(
        EMBEDDING_MODELS_PER_PROVIDER_LIMIT,
        `一次最多新增 ${EMBEDDING_MODELS_PER_PROVIDER_LIMIT} 个模型`,
      ),
    isDefault: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    if (EMBEDDING_PROVIDER_PRESETS[value.provider].apiKeyRequired && !value.apiKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['apiKey'],
        message: `${EMBEDDING_PROVIDER_PRESETS[value.provider].label} 需要填写 API Key`,
      });
    }
    // 同一批里选两次同一个模型没有意义，直接拒绝而不是静默去重
    const seen = new Set<string>();
    value.models.forEach((model, index) => {
      if (seen.has(model.modelId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['models', index, 'modelId'],
          message: `本次新增里重复选择了模型 ${model.modelId}`,
        });
      }
      seen.add(model.modelId);
    });
  });

/**
 * 更新配置（PATCH 语义：未提供 = 不修改）。
 *
 * 一次只改一条模型：改了地址或 Key 不会波及同供应商下的其他模型，
 * 它们可能是用另一个 Key 建的。
 */
export const UpdateEmbeddingModelConfigInputSchema = EmbeddingModelConfigFieldsBase.partial();

export type CreateEmbeddingModelConfigInput = z.infer<
  typeof CreateEmbeddingModelConfigInputSchema
>;
export type UpdateEmbeddingModelConfigInput = z.infer<
  typeof UpdateEmbeddingModelConfigInputSchema
>;

/**
 * 对外 DTO：结构上不存在 apiKey / apiKeyCipher 字段。
 * 编辑页据此判断「已保存」，但不回显任何明文。
 */
export const EmbeddingModelConfigDtoSchema = z.object({
  id: z.string(),
  provider: EmbeddingProviderSchema,
  baseUrl: z.string(),
  modelId: z.string(),
  displayName: z.string(),
  dimensions: z.number().int(),
  maxInputTokens: z.number().int(),
  isDefault: z.boolean(),
  /** 是否已保存 API Key */
  hasApiKey: z.boolean(),
  /** 末 4 位，仅用于界面提示 */
  apiKeyHint: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EmbeddingModelConfigDto = z.infer<typeof EmbeddingModelConfigDtoSchema>;

export const EmbeddingModelConfigListDtoSchema = z.object({
  items: z.array(EmbeddingModelConfigDtoSchema),
});
export type EmbeddingModelConfigListDto = z.infer<typeof EmbeddingModelConfigListDtoSchema>;

// ---------------------------------------------------------------------------
// 模型列表：服务端用已保存（或表单中）的凭据代理拉取 {baseUrl}/models
// ---------------------------------------------------------------------------

/** 模型 ID 里出现这些片段时，大概率是向量模型（仅界面提示，不拦截） */
const EMBEDDING_MODEL_ID_HINT = /embed|embedding|bge|e5-|gte-|voyage|jina/i;

/** 模型 ID 是否看起来像向量模型：只用于界面标注，不作为保存 / 测试的判断依据 */
export function isLikelyEmbeddingModelId(modelId: string): boolean {
  return EMBEDDING_MODEL_ID_HINT.test(modelId.trim());
}

export const EmbeddingModelInfoSchema = z.object({
  id: z.string(),
  /** 展示名；多数供应商不返回 */
  name: z.string().nullable(),
  ownedBy: z.string().nullable(),
  /** 模型 ID 是否看起来像向量模型（仅界面提示） */
  looksLikeEmbedding: z.boolean(),
});
export type EmbeddingModelInfo = z.infer<typeof EmbeddingModelInfoSchema>;

export const EmbeddingModelListDtoSchema = z.object({
  items: z.array(EmbeddingModelInfoSchema),
});
export type EmbeddingModelListDto = z.infer<typeof EmbeddingModelListDtoSchema>;

/**
 * 拉取模型列表的入参。
 *
 * - apiKey 非空：直接用它（新建时还没落库）；
 * - apiKey 省略且给了 configId：回退到该配置已保存的密文（编辑时未重填 Key）。
 */
export const EmbeddingModelProbeInputSchema = z.object({
  baseUrl: LlmBaseUrlSchema,
  apiKey: z.string().trim().min(1, 'API Key 不能为空').max(512).optional(),
  configId: z.string().trim().min(1).optional(),
});
export type EmbeddingModelProbeInput = z.infer<typeof EmbeddingModelProbeInputSchema>;

// ---------------------------------------------------------------------------
// 模型测试：服务端用凭据向上游发一次最小 /embeddings 请求，验证「Key + 地址 + 模型」真的能用
// ---------------------------------------------------------------------------

/**
 * 测试入参。
 *
 * - apiKey 非空：直接用它（表单里还没保存）；
 * - apiKey 省略且给了 configId：回退到该配置已保存的密文（编辑 / 列表里点测试）；
 * - 两者都没有：千问云必须带 Key，缺 Key 会被拒绝。
 *
 * dimensions 只是「配置里声明的维度」，用于和上游实际返回的维度做比对；
 * 服务端不会把它作为请求参数下发——多数上游不接受该参数，静默下发只会换来 400。
 */
export const EmbeddingModelTestInputSchema = z.object({
  provider: EmbeddingProviderSchema,
  baseUrl: LlmBaseUrlSchema,
  modelId: z
    .string()
    .trim()
    .min(1, '请填写 Model ID')
    .max(120, 'Model ID 最多 120 个字符')
    .regex(EMBEDDING_MODEL_ID_PATTERN, 'Model ID 仅允许字母、数字与 . _ : - /'),
  dimensions: z
    .number()
    .int('向量维度必须是整数')
    .min(EMBEDDING_DIMENSIONS_MIN)
    .max(EMBEDDING_DIMENSIONS_MAX)
    .optional(),
  apiKey: z.string().trim().min(1, 'API Key 不能为空').max(512).optional(),
  configId: z.string().trim().min(1).optional(),
});
export type EmbeddingModelTestInput = z.infer<typeof EmbeddingModelTestInputSchema>;

/**
 * 测试结果。
 *
 * 上游报错（401 / 404 / 5xx / 超时 / 非 JSON）一律以 ok=false + 摘要返回 200：
 * 测试是诊断动作，用户要看的是「为什么失败」，而不是一个笼统的 502。
 * 入参非法（内网地址、缺 Key、configId 越权）仍按 400 / 404 抛。
 */
export const EmbeddingModelTestResultDtoSchema = z.object({
  ok: z.boolean(),
  /** 上游 HTTP 状态码；网络层失败（不可达 / 超时）时为 null */
  status: z.number().int().nullable(),
  latencyMs: z.number().int(),
  /** 失败摘要，成功时为 null */
  message: z.string().nullable(),
  /** 上游回显的模型名 */
  model: z.string().nullable(),
  /** 上游实际返回的向量维度；失败时为 null */
  dimensions: z.number().int().nullable(),
  /** 实际维度与配置里声明的维度不一致（仅 ok=true 时可能为 true；不阻断保存） */
  dimensionMismatch: z.boolean(),
  /** 向量前若干维，仅用于确认「真的拿到了向量」；失败时为 null */
  vectorPreview: z.array(z.number()).nullable(),
  usage: z
    .object({
      promptTokens: z.number().int().nullable(),
      totalTokens: z.number().int().nullable(),
    })
    .nullable(),
});
export type EmbeddingModelTestResultDto = z.infer<typeof EmbeddingModelTestResultDtoSchema>;
