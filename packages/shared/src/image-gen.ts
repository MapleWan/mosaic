import { z } from 'zod';
import { LLM_PROVIDER_PRESETS, LlmBaseUrlSchema } from './llm.js';

/**
 * 用户级文生图（image generation）模型配置契约。
 *
 * 一条配置 = 供应商 + 端点(baseURL) + 凭据(API Key) + 模型(Model ID)，归属单个用户。
 * 供应商目前只开放 MiniMax，预设与提示文案在本文件单独声明。
 *
 * 本文件只放契约与纯函数，不依赖 Prisma、数据库或 HTTP 客户端。
 */

/**
 * 文生图供应商：目前只开放 MiniMax。
 *
 * 刻意不直接复用 LlmProviderSchema：对话模型可以接多家，文生图先只落 MiniMax。
 * 之后要放开时在这里加成员，并同步 IMAGE_GEN_PROVIDER_PRESETS 与 IMAGE_GEN_PROVIDER_ORDER；
 * 数据库列仍是 LlmProvider 枚举，无需为此单独迁移。
 */
export const ImageGenProviderSchema = z.enum(['minimax']);
export type ImageGenProvider = z.infer<typeof ImageGenProviderSchema>;

export type ImageGenProviderPreset = {
  /** 界面展示名（与 LLM 保持同一来源，避免两处漂移） */
  label: string;
  /** 默认基地址；null 表示必须手填 */
  defaultBaseUrl: string | null;
  /** 是否必须提供 API Key */
  apiKeyRequired: boolean;
  /** 界面提示：说明端点形态与测试成本 */
  hint: string;
};

/**
 * 供应商预设：label / defaultBaseUrl / apiKeyRequired 直接沿用 LLM 预设，
 * 这里只补文生图特有的提示文案。
 *
 * baseURL 与对话模型同口径（…/v1）：image-01 系列拼 /image_generation，
 * H3 系列拼 /images/generations（OpenAI 兼容形态），由服务端按 Model ID 自动选择。
 */
export const IMAGE_GEN_PROVIDER_PRESETS = {
  minimax: {
    ...LLM_PROVIDER_PRESETS.minimax,
    hint: 'image-01 系列走原生端点，MiniMax-H3 系列自动切到 OpenAI 兼容端点；国际站把地址换成 https://api.minimax.io/v1。「测试」会真实生成一张图（约 0.03 元起），返回的链接是临时地址。',
  },
} satisfies Record<ImageGenProvider, ImageGenProviderPreset>;

/** 供应商展示顺序（前端固定顺序） */
export const IMAGE_GEN_PROVIDER_ORDER: readonly ImageGenProvider[] = ['minimax'];

/**
 * 单个用户在同一供应商下最多可保存的模型数量。
 *
 * 与 LLM / embedding 同口径：同一供应商可以分多次新增、每次用不同的 API Key，限额按「供应商」计。
 */
export const IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT = 10;

/**
 * MiniMax 官方生图模型候选：原生端点没有 /models 列表可拉，
 * 这里维护一份已知清单供界面勾选；新模型可以手填 Model ID，不拦截保存。
 */
export const IMAGE_GEN_MODEL_CANDIDATES = [
  { id: 'image-01', description: '主力款，约 0.025 元/张' },
  { id: 'image-01-live', description: '手绘 / 动漫风增强' },
  { id: 'MiniMax-H3-Image', description: '新一代，按 token 计费' },
  { id: 'MiniMax-H3-Image-Highspeed', description: 'H3 高速档，价格约 1.6~2 倍' },
] as const;

/** H3 系列走 OpenAI 兼容端点（/images/generations），其余走原生 /image_generation */
export function isMiniMaxH3ModelId(modelId: string): boolean {
  return /^MiniMax-H3/i.test(modelId.trim());
}

/** Model ID：与 LLM / embedding 同一形态（image-01、MiniMax-H3-Image…） */
const IMAGE_GEN_MODEL_ID_PATTERN = /^[A-Za-z0-9._:\-/]+$/;

/**
 * 配置字段基座：刻意不带任何 .default()。
 * 更新 schema 从本基座 .partial() 派生，避免 zod v4 下 .partial() 不剥离 .default()
 * 导致「未提交的字段被默认值覆盖」。
 */
const ImageGenModelConfigFieldsBase = z.object({
  provider: ImageGenProviderSchema,
  // 与 LLM 同一套 baseURL 校验：只接受基地址，且禁止以请求路径结尾
  baseUrl: LlmBaseUrlSchema,
  modelId: z
    .string()
    .trim()
    .min(1, '请填写 Model ID')
    .max(120, 'Model ID 最多 120 个字符')
    .regex(IMAGE_GEN_MODEL_ID_PATTERN, 'Model ID 仅允许字母、数字与 . _ : - /'),
  displayName: z
    .string()
    .trim()
    .min(1, '请填写显示名')
    .max(80, '显示名最多 80 个字符'),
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
const ImageGenModelDraftSchema = z.object({
  modelId: ImageGenModelConfigFieldsBase.shape.modelId,
  displayName: ImageGenModelConfigFieldsBase.shape.displayName,
});

/**
 * 新增模型：一次提交可以带一个或多个模型，共享同一份供应商 + 地址 + API Key。
 *
 * 同一供应商可以分多次新增（每次用另一个 Key），所以这里不要求也不提供「复用已保存凭据」：
 * MiniMax 必须带 Key。
 *
 * isDefault 只作用在本次的第一个模型上：每用户至多一条默认配置。
 */
export const CreateImageGenModelConfigInputSchema = z
  .object({
    provider: ImageGenProviderSchema,
    baseUrl: LlmBaseUrlSchema,
    apiKey: ImageGenModelConfigFieldsBase.shape.apiKey.optional(),
    models: z
      .array(ImageGenModelDraftSchema)
      .min(1, '请至少选择一个模型')
      .max(
        IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT,
        `一次最多新增 ${IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT} 个模型`,
      ),
    isDefault: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    if (IMAGE_GEN_PROVIDER_PRESETS[value.provider].apiKeyRequired && !value.apiKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['apiKey'],
        message: `${IMAGE_GEN_PROVIDER_PRESETS[value.provider].label} 需要填写 API Key`,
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
export const UpdateImageGenModelConfigInputSchema = ImageGenModelConfigFieldsBase.partial();

export type CreateImageGenModelConfigInput = z.infer<typeof CreateImageGenModelConfigInputSchema>;
export type UpdateImageGenModelConfigInput = z.infer<typeof UpdateImageGenModelConfigInputSchema>;

/**
 * 对外 DTO：结构上不存在 apiKey / apiKeyCipher 字段。
 * 编辑页据此判断「已保存」，但不回显任何明文。
 */
export const ImageGenModelConfigDtoSchema = z.object({
  id: z.string(),
  provider: ImageGenProviderSchema,
  baseUrl: z.string(),
  modelId: z.string(),
  displayName: z.string(),
  isDefault: z.boolean(),
  /** 是否已保存 API Key */
  hasApiKey: z.boolean(),
  /** 末 4 位，仅用于界面提示 */
  apiKeyHint: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ImageGenModelConfigDto = z.infer<typeof ImageGenModelConfigDtoSchema>;

export const ImageGenModelConfigListDtoSchema = z.object({
  items: z.array(ImageGenModelConfigDtoSchema),
});
export type ImageGenModelConfigListDto = z.infer<typeof ImageGenModelConfigListDtoSchema>;

// ---------------------------------------------------------------------------
// 模型测试：服务端用凭据向上游真实生成一张图，验证「Key + 地址 + 模型」真的能用
// ---------------------------------------------------------------------------

/**
 * 测试入参。
 *
 * - apiKey 非空：直接用它（表单里还没保存）；
 * - apiKey 省略且给了 configId：回退到该配置已保存的密文（编辑 / 列表里点测试）；
 * - 两者都没有：MiniMax 必须带 Key，缺 Key 会被拒绝。
 *
 * 测试会真实消耗一次生图额度（image-01 约 0.025 元/张），界面要明示这一点。
 */
export const ImageGenModelTestInputSchema = z.object({
  provider: ImageGenProviderSchema,
  baseUrl: LlmBaseUrlSchema,
  modelId: z
    .string()
    .trim()
    .min(1, '请填写 Model ID')
    .max(120, 'Model ID 最多 120 个字符')
    .regex(IMAGE_GEN_MODEL_ID_PATTERN, 'Model ID 仅允许字母、数字与 . _ : - /'),
  apiKey: z.string().trim().min(1, 'API Key 不能为空').max(512).optional(),
  configId: z.string().trim().min(1).optional(),
});
export type ImageGenModelTestInput = z.infer<typeof ImageGenModelTestInputSchema>;

/**
 * 测试结果。
 *
 * 上游报错（401 / 402 余额不足 / 5xx / 超时 / 非 JSON / base_resp 非 0）一律以
 * ok=false + 摘要返回 200：测试是诊断动作，用户要看的是「为什么失败」。
 * 入参非法（内网地址、缺 Key、configId 越权）仍按 400 / 404 抛。
 */
export const ImageGenModelTestResultDtoSchema = z.object({
  ok: z.boolean(),
  /** 上游 HTTP 状态码；网络层失败（不可达 / 超时）时为 null */
  status: z.number().int().nullable(),
  latencyMs: z.number().int(),
  /** 失败摘要，成功时为 null */
  message: z.string().nullable(),
  /** 上游回显的模型名（多数情况不返回） */
  model: z.string().nullable(),
  /**
   * 生成图片的临时链接（约 24 小时有效），仅用于确认「真的拿到了图」；
   * 上游只回 base64 或失败时为 null。
   */
  imageUrl: z.string().nullable(),
});
export type ImageGenModelTestResultDto = z.infer<typeof ImageGenModelTestResultDtoSchema>;