import { z } from 'zod';

/**
 * 用户级 LLM 模型配置契约。
 *
 * 一条配置 = 供应商 + 端点(baseURL) + 凭据(API Key) + 模型(Model ID) + 能力参数，
 * 归属单个用户；供应商差异只允许出现在 LLM_PROVIDER_PRESETS 与后续的 adapter 层，
 * 业务代码不得散落 if (provider === 'deepseek') 这类判断。
 */

/** LLM 供应商：内置三家国内官方服务 + OpenAI Compatible 自定义端点 */
export const LlmProviderSchema = z.enum([
  'minimax',
  'deepseek',
  'qianwen',
  'openai_compatible',
]);
export type LlmProvider = z.infer<typeof LlmProviderSchema>;

/**
 * 思考强度：存供应商官方原值，不做跨厂商归一化。
 *
 * - `auto`：不下发该参数，交给模型官方默认值；
 * - `none`：关闭思考；
 * - 其余为官方档位原值。
 *
 * 某个模型到底支持哪些档位、默认是哪一档，由「供应商 + 模型」决定，
 * 见 resolveLlmReasoningCapability 与 /models 返回的 effort 元数据。
 */
export const LlmReasoningEffortSchema = z.enum([
  'auto',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);
export type LlmReasoningEffort = z.infer<typeof LlmReasoningEffortSchema>;

/** 思考强度展示文案（前端下拉） */
export const LLM_REASONING_EFFORT_LABELS: Record<LlmReasoningEffort, string> = {
  auto: '跟随模型默认',
  none: '关闭思考',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
};

export type LlmProviderPreset = {
  /** 界面展示名 */
  label: string;
  /**
   * 内置供应商的默认基地址，由系统预填且允许用户修改；
   * OpenAI Compatible 没有统一地址，必须用户填写。
   * 均以各家官方文档为准（2026-12 复核），改动只影响这里一处。
   */
  defaultBaseUrl: string | null;
  /** 是否必须提供 API Key：本地自建端点可留空 */
  apiKeyRequired: boolean;
};

/**
 * 内置供应商预设。
 *
 * 刻意不提供「默认选中的供应商」：新建表单初始不预选，由用户自己选。
 * 思考强度的可选档位不在这里——它随模型而变，见 resolveLlmReasoningCapability。
 */
export const LLM_PROVIDER_PRESETS = {
  minimax: {
    label: 'MiniMax',
    defaultBaseUrl: 'https://api.minimaxi.com/v1',
    apiKeyRequired: true,
  },
  deepseek: {
    label: 'DeepSeek',
    // 官方 base_url 不带 /v1：对话端点是 {base}/chat/completions，模型列表是 {base}/models
    defaultBaseUrl: 'https://api.deepseek.com',
    apiKeyRequired: true,
  },
  qianwen: {
    label: '千问 AI',
    defaultBaseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
    apiKeyRequired: true,
  },
  openai_compatible: {
    label: 'OpenAI Compatible',
    defaultBaseUrl: null,
    apiKeyRequired: false,
  },
} satisfies Record<LlmProvider, LlmProviderPreset>;

/** 供应商展示顺序（前端下拉固定顺序） */
export const LLM_PROVIDER_ORDER: readonly LlmProvider[] = [
  'minimax',
  'deepseek',
  'qianwen',
  'openai_compatible',
];

/**
 * 单个用户在同一供应商下最多可保存的模型数量。
 *
 * 同一供应商可以分多次新增、每次用不同的 API Key，所以限额按「供应商」计而不是按连接计。
 */
export const LLM_MODELS_PER_PROVIDER_LIMIT = 10;

/** 禁止出现在 baseURL 里的路径后缀：baseURL 只存基地址 */
const FORBIDDEN_BASE_URL_SUFFIXES = [
  '/chat/completions',
  '/completions',
  '/messages',
  '/embeddings',
  '/image_generation',
  '/images/generations',
];

/** http(s) + 主机 + 可选端口 + 可选路径；不允许 userinfo / query / hash / 空白 */
const BASE_URL_PATTERN = /^https?:\/\/[A-Za-z0-9._~%-]+(?::\d{1,5})?(?:\/[^\s?#]*)?$/;

/** 去掉尾部斜杠，得到可直接拼接 /chat/completions 的基地址 */
export function normalizeLlmBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

/**
 * baseURL 校验：只接受基地址。
 *
 * - 必填 http/https，不允许 userinfo（防止 https://evil.com@host 混淆）
 * - 不允许 query / hash / 空白字符
 * - 不允许以 /chat/completions 等请求路径结尾（那是完整端点，不是基地址）
 */
export const LlmBaseUrlSchema = z
  .string()
  .trim()
  .min(1, '请填写服务地址')
  .max(200, '服务地址最多 200 个字符')
  .superRefine((value, ctx) => {
    if (!BASE_URL_PATTERN.test(value)) {
      ctx.addIssue({
        code: 'custom',
        message: '服务地址格式不正确，应为 http(s)://主机[:端口][/路径]',
      });
      return;
    }
    const lowered = value.toLowerCase();
    if (FORBIDDEN_BASE_URL_SUFFIXES.some((suffix) => lowered.endsWith(suffix))) {
      ctx.addIssue({
        code: 'custom',
        message: '只填写基地址即可，不要包含 /chat/completions 等请求路径',
      });
      return;
    }
    if (!extractLlmBaseUrlHost(value)) {
      ctx.addIssue({ code: 'custom', message: '服务地址缺少主机名' });
    }
  });

/** 从 baseURL 里取出主机名（小写，不含端口）；解析失败返回 null */
export function extractLlmBaseUrlHost(baseUrl: string): string | null {
  const match = /^https?:\/\/([^/:?#]+)(?::\d{1,5})?(?:\/|$)/i.exec(baseUrl.trim());
  if (!match) return null;
  return match[1].toLowerCase();
}

/** 内网 / 本机 / 链路本地主机判定：这些地址不得作为用户可配的服务端点 */
const PRIVATE_HOST_PATTERNS: RegExp[] = [
  /^localhost$/,
  /\.localhost$/,
  /\.local$/,
  /\.internal$/,
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^\[?::1\]?$/,
  /^\[?fc[0-9a-f]{2}:/,
  /^\[?fe[0-9a-f]{2}:/,
];

/**
 * baseURL 主机是否属于内网 / 本机 / 链路本地。
 * 用户可自定义地址，服务端后续会真实请求，故必须挡住 SSRF 内网探测面。
 */
export function isPrivateLlmBaseUrl(baseUrl: string): boolean {
  const host = extractLlmBaseUrlHost(baseUrl);
  if (!host) return true;
  return PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

/** Model ID：各厂商常见形态（deepseek-chat、qwen-max、gpt-4o…） */
const LLM_MODEL_ID_PATTERN = /^[A-Za-z0-9._:\-/]+$/;

/**
 * 配置字段基座：刻意不带任何 .default()。
 * 更新 schema 从本基座 .partial() 派生，避免 zod v4 下 .partial() 不剥离 .default()
 * 导致「未提交的字段被默认值覆盖」。
 */
const LlmModelConfigFieldsBase = z.object({
  provider: LlmProviderSchema,
  baseUrl: LlmBaseUrlSchema,
  modelId: z
    .string()
    .trim()
    .min(1, '请填写 Model ID')
    .max(120, 'Model ID 最多 120 个字符')
    .regex(LLM_MODEL_ID_PATTERN, 'Model ID 仅允许字母、数字与 . _ : - /'),
  displayName: z
    .string()
    .trim()
    .min(1, '请填写显示名')
    .max(80, '显示名最多 80 个字符'),
  /** 模型上下文窗口（token）：用于输入裁剪与 token 预算；界面以 K 为单位输入 */
  contextWindow: z
    .number()
    .int('上下文窗口必须是整数')
    .min(1024, '上下文窗口至少 1K（1024 token）')
    .max(4_000_000, '上下文窗口最多 400 万 token'),
  reasoningEffort: LlmReasoningEffortSchema,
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
const LlmModelDraftSchema = z.object({
  modelId: LlmModelConfigFieldsBase.shape.modelId,
  displayName: LlmModelConfigFieldsBase.shape.displayName,
  contextWindow: LlmModelConfigFieldsBase.shape.contextWindow,
  reasoningEffort: LlmReasoningEffortSchema.default('auto'),
});

/**
 * 新增模型：一次提交可以带一个或多个模型，共享同一份供应商 + 地址 + API Key。
 *
 * 同一供应商可以分多次新增（每次用另一个 Key），所以这里不要求也不提供「复用已保存凭据」：
 * 内置供应商必须带 Key，OpenAI Compatible 允许不带（本地自建端点）。
 *
 * isDefault 只作用在本次的第一个模型上：每用户至多一条默认配置。
 */
export const CreateLlmModelConfigInputSchema = z
  .object({
    provider: LlmProviderSchema,
    baseUrl: LlmBaseUrlSchema,
    apiKey: LlmModelConfigFieldsBase.shape.apiKey.optional(),
    models: z
      .array(LlmModelDraftSchema)
      .min(1, '请至少选择一个模型')
      .max(LLM_MODELS_PER_PROVIDER_LIMIT, `一次最多新增 ${LLM_MODELS_PER_PROVIDER_LIMIT} 个模型`),
    isDefault: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    // 内置三家走官方云服务，必须有 Key；OpenAI Compatible 允许为空（本地自建）
    if (LLM_PROVIDER_PRESETS[value.provider].apiKeyRequired && !value.apiKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['apiKey'],
        message: `${LLM_PROVIDER_PRESETS[value.provider].label} 需要填写 API Key`,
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
export const UpdateLlmModelConfigInputSchema = LlmModelConfigFieldsBase.partial();

export type CreateLlmModelConfigInput = z.infer<typeof CreateLlmModelConfigInputSchema>;
export type UpdateLlmModelConfigInput = z.infer<typeof UpdateLlmModelConfigInputSchema>;

/**
 * 对外 DTO：结构上不存在 apiKey / apiKeyCipher 字段。
 * 编辑页据此判断「已保存」，但不回显任何明文。
 */
export const LlmModelConfigDtoSchema = z.object({
  id: z.string(),
  provider: LlmProviderSchema,
  baseUrl: z.string(),
  modelId: z.string(),
  displayName: z.string(),
  contextWindow: z.number().int(),
  reasoningEffort: LlmReasoningEffortSchema,
  isDefault: z.boolean(),
  /** 是否已保存 API Key */
  hasApiKey: z.boolean(),
  /** 末 4 位，仅用于界面提示 */
  apiKeyHint: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LlmModelConfigDto = z.infer<typeof LlmModelConfigDtoSchema>;

export const LlmModelConfigListDtoSchema = z.object({
  items: z.array(LlmModelConfigDtoSchema),
});
export type LlmModelConfigListDto = z.infer<typeof LlmModelConfigListDtoSchema>;

// ---------------------------------------------------------------------------
// 思考强度能力：档位由「模型」决定，不由供应商决定
// ---------------------------------------------------------------------------

export type LlmReasoningCapability = {
  /** 官方可选档位（不含 auto / none）；空数组表示该模型不支持调节 */
  supportedLevels: readonly LlmReasoningEffort[];
  /** 官方默认档位；不支持调节时为 auto */
  defaultLevel: LlmReasoningEffort;
  /** 是否允许关闭思考 */
  canDisableThinking: boolean;
  /** 界面提示 */
  hint: string;
};

/** 界面可选的完整档位序列：auto → 官方档位 → none */
export function buildReasoningOptions(
  capability: LlmReasoningCapability,
): LlmReasoningEffort[] {
  const options: LlmReasoningEffort[] = ['auto', ...capability.supportedLevels];
  if (capability.canDisableThinking) options.push('none');
  return options;
}

const QWEN_LEVELS: readonly LlmReasoningEffort[] = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];
const MINIMAX_LEVELS: readonly LlmReasoningEffort[] = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];
const DEEPSEEK_LEVELS: readonly LlmReasoningEffort[] = ['low', 'high', 'max'];

/**
 * 官方档位表（2026-12 依据各家文档整理）。
 *
 * 只覆盖官方明确写出档位的系列；其余一律不下发思考参数，
 * 宁可少发也不发一个会让服务端报错的参数。
 * 模型 ID 先去掉厂商前缀（如 minimax/MiniMax-M4）并转小写再匹配。
 */
const REASONING_RULES: readonly { match: RegExp; capability: LlmReasoningCapability }[] = [
  {
    // MiniMax M4 / M3.1-Flash：思考强制开启，传 disabled 会 400
    match: /^minimax-m4$|^minimax-m3\.1-flash$/,
    capability: {
      supportedLevels: MINIMAX_LEVELS,
      defaultLevel: 'max',
      canDisableThinking: false,
      hint: '该模型始终开启思考，不支持关闭；默认 max。',
    },
  },
  {
    match: /^minimax-m3$/,
    capability: {
      supportedLevels: [],
      defaultLevel: 'auto',
      canDisableThinking: true,
      hint: 'MiniMax-M3 不支持调节思考深度，档位会被忽略；只可关闭思考。',
    },
  },
  {
    match: /^minimax-/,
    capability: {
      supportedLevels: [],
      defaultLevel: 'auto',
      canDisableThinking: false,
      hint: 'MiniMax M2 系列为纯推理模型，不支持调节或关闭思考。',
    },
  },
  {
    match: /^qwen4-/,
    capability: {
      supportedLevels: QWEN_LEVELS,
      defaultLevel: 'high',
      canDisableThinking: true,
      hint: 'qwen4 系列默认 high；minimal/low 映射为 low，medium/high 映射为 high，xhigh/max 映射为 xhigh。',
    },
  },
  {
    match: /^qwen3\.8-|^qwen3\.6-flash$/,
    capability: {
      supportedLevels: QWEN_LEVELS,
      defaultLevel: 'xhigh',
      canDisableThinking: true,
      hint: 'Qwen3.8 系列默认 xhigh；minimal/low 映射为 low，medium 映射为 medium，high/xhigh/max 映射为 xhigh。',
    },
  },
  {
    match: /^qwen/,
    capability: {
      supportedLevels: [],
      defaultLevel: 'auto',
      canDisableThinking: true,
      hint: '该系列只支持思考开关，不支持调节思考强度。',
    },
  },
  {
    // DeepSeek 的档位以 /models 返回的 effort 为准，此处仅作拉取失败时的兜底
    match: /^deepseek/,
    capability: {
      supportedLevels: DEEPSEEK_LEVELS,
      defaultLevel: 'high',
      canDisableThinking: true,
      hint: '以拉取到的模型列表为准；拉取失败时按官方默认 low / high / max。',
    },
  },
];

const OPENAI_COMPATIBLE_CAPABILITY: LlmReasoningCapability = {
  supportedLevels: [],
  defaultLevel: 'auto',
  canDisableThinking: false,
  hint: '自定义端点无法预知支持哪些思考参数，默认不下发。',
};

const UNKNOWN_CAPABILITY: LlmReasoningCapability = {
  supportedLevels: [],
  defaultLevel: 'auto',
  canDisableThinking: false,
  hint: '该模型未声明思考强度能力，保存的值不会被下发。',
};

/** 去掉厂商前缀并转小写，便于跨平台模型 ID 匹配 */
function normalizeModelIdForMatch(modelId: string): string {
  const trimmed = modelId.trim().toLowerCase();
  const slashIndex = trimmed.lastIndexOf('/');
  return slashIndex >= 0 ? trimmed.slice(slashIndex + 1) : trimmed;
}

/** 查某模型的思考强度能力；内置供应商按模型 ID 匹配，自定义端点一律不下发 */
export function resolveLlmReasoningCapability(
  provider: LlmProvider,
  modelId: string,
): LlmReasoningCapability {
  if (provider === 'openai_compatible') return OPENAI_COMPATIBLE_CAPABILITY;
  if (!modelId.trim()) return UNKNOWN_CAPABILITY;
  const normalized = normalizeModelIdForMatch(modelId);
  for (const rule of REASONING_RULES) {
    if (rule.match.test(normalized)) return rule.capability;
  }
  return UNKNOWN_CAPABILITY;
}

/**
 * 用 /models 返回的 effort 元数据覆盖静态能力表。
 *
 * 官方接口的 supported_levels 不含 none（关闭思考是另一个参数），
 * 所以 canDisableThinking 仍以静态表为准。
 */
export function applyEffortMetadata(
  capability: LlmReasoningCapability,
  metadata: {
    supportedEfforts?: readonly LlmReasoningEffort[] | null;
    defaultEffort?: LlmReasoningEffort | null;
  },
): LlmReasoningCapability {
  const supported = metadata.supportedEfforts?.filter(
    (level) => level !== 'auto' && level !== 'none',
  );
  if (!supported || supported.length === 0) return capability;
  return {
    ...capability,
    supportedLevels: supported,
    defaultLevel: metadata.defaultEffort ?? capability.defaultLevel,
    hint: `${capability.hint}（档位来自官方模型列表）`,
  };
}

// ---------------------------------------------------------------------------
// 模型列表：服务端用已保存（或表单中）的凭据代理拉取 {baseUrl}/models
// ---------------------------------------------------------------------------

export const LlmModelInfoSchema = z.object({
  id: z.string(),
  /** 展示名；多数供应商不返回 */
  name: z.string().nullable(),
  ownedBy: z.string().nullable(),
  /** 上下文窗口（token）；仅 DeepSeek 等少数供应商返回 */
  contextWindow: z.number().int().positive().nullable(),
  maxOutputTokens: z.number().int().positive().nullable(),
  /** 官方支持的思考档位（不含 auto / none） */
  supportedEfforts: z.array(LlmReasoningEffortSchema).nullable(),
  defaultEffort: LlmReasoningEffortSchema.nullable(),
});
export type LlmModelInfo = z.infer<typeof LlmModelInfoSchema>;

export const LlmModelListDtoSchema = z.object({
  items: z.array(LlmModelInfoSchema),
});
export type LlmModelListDto = z.infer<typeof LlmModelListDtoSchema>;

/**
 * 拉取模型列表的入参。
 *
 * - apiKey 非空：直接用它（新建时还没落库）；
 * - apiKey 省略且给了 configId：回退到该配置已保存的密文（编辑时未重填 Key）。
 */
export const LlmModelProbeInputSchema = z.object({
  baseUrl: LlmBaseUrlSchema,
  apiKey: z.string().trim().min(1, 'API Key 不能为空').max(512).optional(),
  configId: z.string().trim().min(1).optional(),
});
export type LlmModelProbeInput = z.infer<typeof LlmModelProbeInputSchema>;

// ---------------------------------------------------------------------------
// 模型测试：服务端用凭据向上游发一次最小对话请求，验证「Key + 地址 + 模型」真的能用
// ---------------------------------------------------------------------------

/**
 * 测试入参。
 *
 * - apiKey 非空：直接用它（表单里还没保存）；
 * - apiKey 省略且给了 configId：回退到该配置已保存的密文（编辑 / 列表里点测试）；
 * - 两者都没有：仅当供应商不强制 Key（如本地自建端点）时允许，不带 Authorization。
 */
export const LlmModelTestInputSchema = z.object({
  provider: LlmProviderSchema,
  baseUrl: LlmBaseUrlSchema,
  modelId: z
    .string()
    .trim()
    .min(1, '请填写 Model ID')
    .max(120, 'Model ID 最多 120 个字符')
    .regex(LLM_MODEL_ID_PATTERN, 'Model ID 仅允许字母、数字与 . _ : - /'),
  /** 保存时的思考强度；服务端只在模型官方支持该档位时才下发 */
  reasoningEffort: LlmReasoningEffortSchema.optional(),
  apiKey: z.string().trim().min(1, 'API Key 不能为空').max(512).optional(),
  configId: z.string().trim().min(1).optional(),
});
export type LlmModelTestInput = z.infer<typeof LlmModelTestInputSchema>;

/**
 * 测试结果。
 *
 * 上游报错（401 / 404 / 5xx / 超时 / 非 JSON）一律以 ok=false + 摘要返回 200：
 * 测试是诊断动作，用户要看的是「为什么失败」，而不是一个笼统的 502。
 * 入参非法（内网地址、缺 Key、configId 越权）仍按 400 / 404 抛。
 */
export const LlmModelTestResultDtoSchema = z.object({
  ok: z.boolean(),
  /** 上游 HTTP 状态码；网络层失败（不可达 / 超时）时为 null */
  status: z.number().int().nullable(),
  latencyMs: z.number().int(),
  /** 失败摘要，成功时为 null */
  message: z.string().nullable(),
  /** 上游回显的模型名 */
  model: z.string().nullable(),
  /** 首条回复内容（截断） */
  content: z.string().nullable(),
  finishReason: z.string().nullable(),
  usage: z
    .object({
      promptTokens: z.number().int().nullable(),
      completionTokens: z.number().int().nullable(),
      totalTokens: z.number().int().nullable(),
    })
    .nullable(),
  /** 本次实际下发的思考档位；null = 未下发（auto / none / 模型不支持） */
  sentReasoningEffort: LlmReasoningEffortSchema.nullable(),
});
export type LlmModelTestResultDto = z.infer<typeof LlmModelTestResultDtoSchema>;
