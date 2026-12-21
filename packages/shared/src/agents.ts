import { z } from 'zod';
import { DateTimeStringSchema, SlugSchema } from './common.js';
import { KnowledgeSearchItemDtoSchema, MAX_KNOWLEDGE_SEARCH_ITEMS } from './knowledge.js';

/**
 * 智能体（Agents）：主智能体 + 可扩展的子智能体注册表。
 *
 * 契约设计遵循两条约束：
 * - key 一律用受限字符串而非 enum —— 新增智能体只改服务端注册表，不触碰前后端契约；
 * - 前端只消费本文件的 DTO 与 `agent-events.ts` 的事件联合类型，不感知 LangGraph 内部结构。
 *
 * 本期（第一期）只交付主智能体：只读工具 + Proposal 审批骨架，无任何写工具。
 */

/** 智能体标识：小写字母 / 数字 / 连字符（如 assistant、daily-digest） */
export const AgentKeySchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '智能体 key 仅允许小写字母、数字与连字符')
  .max(64);
export type AgentKey = z.infer<typeof AgentKeySchema>;

/** 工具标识：命名空间.动作，动作部分用 camelCase（如 journal.getToday） */
export const ToolKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)+$/, '工具 key 须为 namespace.action 形式')
  .max(96);
export type ToolKey = z.infer<typeof ToolKeySchema>;

/**
 * 运行预算与配额的默认值（部署时可被 AGENT_* 环境变量引导、管理后台覆盖，此处仅为前后端共用的口径基准）。
 * 前端用它渲染「还剩多少」，服务端始终以自己的生效值为准——这里的数字只是展示默认。
 */
export const AGENT_LIMITS = {
  /** 单次 run 的图步数上限（LangGraph recursionLimit 的口径） */
  maxSteps: 12,
  /** 单次 run 的 token 总预算（输入 + 输出） */
  tokenBudget: 32_000,
  /** 单次 run 的墙钟上限（毫秒） */
  wallClockMs: 60_000,
  /** 每用户每日 token 上限 */
  dailyTokenLimit: 200_000,
  /** 每用户并发 run 数 */
  userConcurrency: 2,
  /** 全进程并发 run 数 */
  globalConcurrency: 8,
  /** 每用户每分钟 chat 请求数 */
  chatPerMinute: 10,
  /** 审计步骤里 args / result 预览的截断长度 */
  previewChars: 500,
  /** 单条用户消息的长度上限 */
  maxMessageLength: 8_000,
  /** 一次提问最多带几张图：再多既吃 token，也会把模型注意力拉散 */
  maxAttachments: 3,
  /**
   * 单张图片 data URL 的长度上限（字符数）。
   * 客户端已把长边压到 1280、质量 0.82，正常一张在 1MB 以内；
   * 这里留到 6MB 是为了容纳 PNG 截图这类压不下去的情况，同时把请求体兜住。
   */
  maxAttachmentChars: 6_000_000,
  /** Proposal 待确认有效期（毫秒） */
  proposalTtlMs: 24 * 60 * 60 * 1000,
} as const;

/**
 * 可配置预算/闸门的合法区间（前后端共用同一份边界做输入校验）。
 *
 * - min 即历史上服务端 budget.ts 里的硬下限：允许调紧，不允许调成「没有预算」；
 * - max 是防呆上限：输入框 / 接口拒绝离谱值，而不是让它们静默生效。
 * 例外：tokenBudget / dailyTokenLimit 两项语义已是「站点默认」（BYO Key、费用自担），
 * 不再设上限：接口/输入框用 AgentTokenAmountSchema（任意正整数），
 * 这里的 max 只兑住 env 引导路径的 Number 安全上限。
 */
export const AGENT_SETTING_BOUNDS = {
  maxSteps: { min: 2, max: 64 },
  wallClockMs: { min: 5_000, max: 600_000 },
  tokenBudget: { min: 1_000, max: Number.MAX_SAFE_INTEGER },
  dailyTokenLimit: { min: 1_000, max: Number.MAX_SAFE_INTEGER },
  userConcurrency: { min: 1, max: 16 },
  globalConcurrency: { min: 1, max: 64 },
  busyRetryAfterSeconds: { min: 1, max: 300 },
} as const;

function boundedInt(bounds: { min: number; max: number }) {
  return z.number().int().min(bounds.min).max(bounds.max);
}

/** 可写成 null（未自定义，回落默认）的预算字段 */
export const NullableAgentBoundIntSchema = {
  maxSteps: boundedInt(AGENT_SETTING_BOUNDS.maxSteps).nullable(),
  wallClockMs: boundedInt(AGENT_SETTING_BOUNDS.wallClockMs).nullable(),
  tokenBudget: boundedInt(AGENT_SETTING_BOUNDS.tokenBudget).nullable(),
  dailyTokenLimit: boundedInt(AGENT_SETTING_BOUNDS.dailyTokenLimit).nullable(),
  userConcurrency: boundedInt(AGENT_SETTING_BOUNDS.userConcurrency).nullable(),
  globalConcurrency: boundedInt(AGENT_SETTING_BOUNDS.globalConcurrency).nullable(),
  busyRetryAfterSeconds: boundedInt(AGENT_SETTING_BOUNDS.busyRetryAfterSeconds).nullable(),
} as const;

/**
 * 智能体 token 额度字段（用户级自定义 + 站点级默认共用）：
 * BYO Key，费用自担，允许任意正整数（不设上限、不设区间）；null = 未自定义。
 */
export const AgentTokenAmountSchema = z.number().int().min(1).nullable();

export const AgentRunStatusSchema = z.enum([
  'queued',
  'running',
  'awaiting_confirm',
  'succeeded',
  'failed',
  'cancelled',
]);
export type AgentRunStatus = z.infer<typeof AgentRunStatusSchema>;

/** 步骤类型：模型调用 / 工具调用 / 智能体交接 / 提案落库 */
export const AgentStepKindSchema = z.enum(['model', 'tool', 'handoff', 'proposal']);
export type AgentStepKind = z.infer<typeof AgentStepKindSchema>;

export const AgentProposalStatusSchema = z.enum([
  'pending',
  'approved',
  'rejected',
  'applied',
  'failed',
  'expired',
]);
export type AgentProposalStatus = z.infer<typeof AgentProposalStatusSchema>;

/**
 * 单次 run 的用量汇总。存 `agent_runs.usage`（Json），也是 `AgentRunDto.usage` 的形状。
 * 写入侧宽松（历史行可能缺字段），读取侧给全默认值，避免旧数据让整页解析失败。
 */
export const AgentRunUsageSchema = z
  .object({
    steps: z.number().int().min(0).catch(0),
    tokensIn: z.number().int().min(0).catch(0),
    tokensOut: z.number().int().min(0).catch(0),
    wallClockMs: z.number().int().min(0).catch(0),
    /** 是否因预算触顶被截断，以及触顶的原因（steps / tokens / wallClock / dailyTokens） */
    truncated: z.boolean().catch(false),
    stopReason: z.string().nullable().optional().catch(null),
  })
  .partial()
  .transform((value) => ({
    steps: value.steps ?? 0,
    tokensIn: value.tokensIn ?? 0,
    tokensOut: value.tokensOut ?? 0,
    wallClockMs: value.wallClockMs ?? 0,
    truncated: value.truncated ?? false,
    stopReason: value.stopReason ?? null,
  }));
export type AgentRunUsage = z.infer<typeof AgentRunUsageSchema>;

/** 能力清单中的一项：前端据此渲染「能做什么」， unavailable 时给出原因而非静默隐藏 */
export const AgentCatalogItemDtoSchema = z.object({
  key: AgentKeySchema,
  title: z.string(),
  description: z.string(),
  available: z.boolean(),
  /** available=false 时的原因（如「尚未配置聊天模型」），面向用户可读 */
  unavailableReason: z.string().optional(),
});
export type AgentCatalogItemDto = z.infer<typeof AgentCatalogItemDtoSchema>;

/** 工具清单项：只读工具集，供 catalog 展示「主智能体能访问哪些数据」 */
export const AgentToolItemDtoSchema = z.object({
  key: ToolKeySchema,
  title: z.string(),
  description: z.string(),
  kind: z.enum(['read', 'write']),
});
export type AgentToolItemDto = z.infer<typeof AgentToolItemDtoSchema>;

export const AgentCatalogDtoSchema = z.object({
  /** 站点总开关；false 时端点已 404，此字段只为前端兜底渲染 */
  enabled: z.boolean(),
  items: z.array(AgentCatalogItemDtoSchema),
  tools: z.array(AgentToolItemDtoSchema),
  /** 生效中的预算配置（可能与 AGENT_LIMITS 默认值不同，前端展示真实值） */
  limits: z.object({
    maxSteps: z.number().int(),
    tokenBudget: z.number().int(),
    wallClockMs: z.number().int(),
    dailyTokenLimit: z.number().int(),
    maxMessageLength: z.number().int(),
  }),
});
export type AgentCatalogDto = z.infer<typeof AgentCatalogDtoSchema>;

/** POST /api/agents/chat 请求体 */
/**
 * 提问时附带的图片。
 *
 * 传 data URL 而不是图片 id：图片库里的图默认 private，读取要登录态 cookie，
 * 外部模型服务根本抓不到那个地址；内联字节是唯一不依赖对端网络可达性的做法。
 * 代价是请求体变大，所以上限与压缩都在客户端做。
 */
export const AgentImageInputSchema = z.object({
  dataUrl: z
    .string()
    .trim()
    .startsWith('data:image/', '图片必须是 data URL')
    .max(AGENT_LIMITS.maxAttachmentChars),
  /** 原始文件名：只用于审计与无障碍文案，不参与模型输入 */
  name: z.string().trim().max(120).optional(),
});
export type AgentImageInput = z.infer<typeof AgentImageInputSchema>;

/** 历史回放里的一张图：落库的是图片库记录，正文只需要可渲染的地址 */
export const AgentAttachmentDtoSchema = z.object({
  id: z.string(),
  url: z.string().min(1),
  thumbUrl: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type AgentAttachmentDto = z.infer<typeof AgentAttachmentDtoSchema>;

/** 页面上下文里出现的日期口径与 journal 工具一致：YYYY-MM-DD，服务端不做时区自算 */
const AgentPageDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * 「就当前页面提问」的页面上下文：只带**定位标识**，不带正文 / DOM 文本。
 *
 * 设计约束：
 * - kind 白名单制：前端只在自己能解析出实体的页面挂上下文，读不到正文的页面（编辑器草稿、
 *   settings、分享管理）一律不带，避免模型拿着标识却取不到事实；
 * - 后端在 intake 把它拼成带标记的数据段注入本轮消息，**不是指令**：字段值全部经过
 *   slug / 日期 / 长度校验，防 prompt 注入靠格式收窄 + 明确标注来源；
 * - 页面标识只是「用户正在看哪」的坐标，正文一律由工具（posts.read / series.read /
 *   notes.read / knowledge.search）现取，保证新鲜度与归属校验。
 */
export const AgentPageContextSchema = z.discriminatedUnion('kind', [
  /** 自己空间里的文章详情页（别人的公开文章不传：工具读不到，别给模型挖坑） */
  z.object({ kind: z.literal('post'), spaceSlug: SlugSchema, slug: SlugSchema }),
  /** 空间首页（文章列表） */
  z.object({ kind: z.literal('space'), spaceSlug: SlugSchema }),
  /** 系列详情页 */
  z.object({ kind: z.literal('series'), spaceSlug: SlugSchema, slug: SlugSchema }),
  /** 标签页 */
  z.object({ kind: z.literal('tag'), spaceSlug: SlugSchema, tag: z.string().trim().min(1).max(50) }),
  /** 日志工作台的四个页签；timeline 视图可能带 ?day= 选中的日期 */
  z.object({
    kind: z.literal('journal'),
    view: z.enum(['timeline', 'log', 'todos', 'notes']),
    day: AgentPageDaySchema.optional(),
  }),
  /** 全站搜索结果页：带上当前关键词，让智能体接着这个线索深挖 */
  z.object({ kind: z.literal('search'), q: z.string().trim().min(1).max(100) }),
  /** 无数据静态页（目前只有关于页）：仅供模型知道用户在哪 */
  z.object({ kind: z.literal('page'), name: z.enum(['about']) }),
]);
export type AgentPageContext = z.infer<typeof AgentPageContextSchema>;

/** 一条消息最多引用几个对象：再多模型也只会拣重点看，不如迫使用户自己取舍 */
export const MAX_AGENT_MENTIONS = 5;

/**
 * @ 引用的显式对象：用户在输入框里主动点名的文章 / 日志 / 当日待办。
 *
 * 与 pageContext 同一套原则：只带定位标识（slug / day / id），不带标题与正文——
 * 前端选中后会把 `@关键词` 从正文移除，引用可读性由输入区的 chip 承载；
 * 事实一律由工具现取（posts.read 等会带回标题），免得客户端塞一份会过期、
 * 可被伪造的副本进 prompt。
 */
export const AgentMentionSchema = z.discriminatedUnion('kind', [
  /** 自己空间里的文章：馆员 / 管家拿 slug 走 posts.read */
  z.object({ kind: z.literal('post'), spaceSlug: SlugSchema, slug: SlugSchema }),
  /** 某一天的日志：journal.getDay */
  z.object({ kind: z.literal('journal'), day: AgentPageDaySchema }),
  /** 某一天里的具体待办：journal.getDay 后按 id 定位（待办不单独成工具，跟着当天记录走） */
  z.object({ kind: z.literal('todo'), todoId: z.string().min(1).max(64), day: AgentPageDaySchema }),
]);
export type AgentMention = z.infer<typeof AgentMentionSchema>;

/**
 * @ 弹层的候选结果（GET /api/agents/mention-suggest）。
 *
 * 三组各自限量：候选是给键盘秒选的列表，不是搜索页；取数全部走现有服务的
 * viewer 归属收窄，只出自己的内容。条目结构就是 AgentMention 的字段 + 展示用标题。
 */
export const MentionSuggestDtoSchema = z.object({
  posts: z
    .array(
      z.object({
        spaceSlug: SlugSchema,
        slug: SlugSchema,
        title: z.string(),
        updatedAt: DateTimeStringSchema,
      }),
    )
    .max(8),
  journals: z
    .array(
      z.object({
        day: AgentPageDaySchema,
        /** 当天有没有正文（只有待办没写过日志的日子也列，但标出来） */
        hasContent: z.boolean(),
        todoCount: z.number().int().nonnegative(),
      }),
    )
    .max(8),
  todos: z
    .array(
      z.object({
        id: z.string(),
        day: AgentPageDaySchema,
        text: z.string(),
        done: z.boolean(),
      }),
    )
    .max(8),
});
export type MentionSuggestDto = z.infer<typeof MentionSuggestDtoSchema>;

export const AgentChatInputSchema = z
  .object({
    /** 可以只发图不说话；两者都空才拒绝 */
    message: z.string().trim().max(AGENT_LIMITS.maxMessageLength).default(''),
    /** 图片提问：与文字一起作为同一条 HumanMessage 的多模态内容 */
    attachments: z.array(AgentImageInputSchema).max(AGENT_LIMITS.maxAttachments).optional(),
    /** 省略则新建会话；服务端以 conversationId 作为 LangGraph thread_id */
    conversationId: z.string().min(1).max(64).optional(),
    /** 省略则由 supervisor 决定走 direct 还是子智能体 */
    agentKey: AgentKeySchema.optional(),
    /** 省略则回落到 isDefault 的聊天模型配置 */
    modelConfigId: z.string().min(1).max(64).optional(),
    /** 发送那一刻用户所在的页面标识；省略 = 普通提问。见 AgentPageContextSchema */
    pageContext: AgentPageContextSchema.optional(),
    /** 消息里用 @ 显式点名的内容；与 pageContext 同样只进模型看到的消息。见 AgentMentionSchema */
    mentions: z.array(AgentMentionSchema).max(MAX_AGENT_MENTIONS).optional(),
  })
  .refine((input) => input.message.length > 0 || (input.attachments?.length ?? 0) > 0, {
    message: '问题和图片不能同时为空',
    path: ['message'],
  });
export type AgentChatInput = z.infer<typeof AgentChatInputSchema>;

/**
 * 工具结果的结构化展示载荷（引用卡等）。
 *
 * 与 `resultPreview` 的分工：预览是截断到 500 字的审计文本，只够「看一眼调了什么」；
 * payload 是工具自己声明「哪些结果字段值得直接给用户看」，经契约校验后随
 * tool.result 事件下发并落库（agent_steps.result_payload），直播与回放同源。
 *
 * 红线：只装得下展示所需的摘要级字段（标题 / 链接 / 片段），绝不装完整正文或凭据；
 * 不合契约的 payload 在工具层就被丢弃，不会出现在事件与库里。
 */
export const KnowledgeCitationsPayloadSchema = z.object({
  kind: z.literal('knowledge-citations'),
  /** 本次检索的查询词：引用卡组标题用它说清「这是哪次检索的命中」 */
  query: z.string(),
  mode: z.enum(['semantic', 'keyword']),
  degradedReason: z.string().nullable(),
  items: z.array(KnowledgeSearchItemDtoSchema).max(MAX_KNOWLEDGE_SEARCH_ITEMS),
});
export type KnowledgeCitationsPayload = z.infer<typeof KnowledgeCitationsPayloadSchema>;

/** 按 kind 区分的联合：后续 posts.read 深读摘要等新载荷在这里追加成员 */
export const ToolResultPayloadSchema = z.discriminatedUnion('kind', [KnowledgeCitationsPayloadSchema]);
export type ToolResultPayload = z.infer<typeof ToolResultPayloadSchema>;

/**
 * 模型步的正文载荷：该轮模型调用产出的文本段。
 *
 * 用途只有一个：回放时重建「正文段 ↔ 工具调用」的交错时间线 ——
 * run.answer 只有全文，steps 只有工具，没有它刷新后就只能退回「全文在上、工具在下」。
 * 内容就是用户已经看到的回答本身（run.answer 同源），不是新的泄露面；
 * 上限防异常膨胀，超长的畸形输出在回放侧降级为无载荷。
 */
export const AnswerTextPayloadSchema = z.object({
  kind: z.literal('answer-text'),
  text: z.string().min(1).max(64_000),
});
export type AnswerTextPayload = z.infer<typeof AnswerTextPayloadSchema>;

/** 步骤载荷联合：工具步带展示载荷，模型步带正文段；tool.result 事件只允许前者 */
export const StepResultPayloadSchema = z.discriminatedUnion('kind', [
  KnowledgeCitationsPayloadSchema,
  AnswerTextPayloadSchema,
]);
export type StepResultPayload = z.infer<typeof StepResultPayloadSchema>;

/** 审计步骤（对外）：只给截断预览，绝不包含密钥、凭据或完整正文 */
export const AgentStepDtoSchema = z.object({
  id: z.string(),
  index: z.number().int(),
  agentKey: z.string(),
  kind: AgentStepKindSchema,
  toolKey: z.string().nullable(),
  argsPreview: z.string().nullable(),
  resultPreview: z.string().nullable(),
  /** 结构化展示载荷（工具步）或正文段（模型步）；旧行 / 未声明载荷的步骤为 null */
  payload: StepResultPayloadSchema.nullable().optional(),
  ok: z.boolean(),
  latencyMs: z.number().int(),
  tokensIn: z.number().int(),
  tokensOut: z.number().int(),
  createdAt: DateTimeStringSchema,
});
export type AgentStepDto = z.infer<typeof AgentStepDtoSchema>;

/**
 * 提案卡上的交互项（路线 A：批准时补填入参）。
 *
 * 用户的选择 / 输入在 approve 时刻由服务端合并进 args，再过工具自己的 zod schema 复验 ——
 * 交互项只是「允许用户修改提案内容的受限入口」，不是新的写入通道：
 * multiFilter 只能从已有候选里筛，single 只能从预置选项里选，text 只能写 args 已声明的字段。
 * 落库为 agent_proposals.interaction（Json），描述符在提案生成时就固定，前端与 approve 复验都读它。
 */
export const ProposalInteractionOptionSchema = z.object({
  /** 提交值；multiFilter 里是 args[key] 数组的元素下标字符串 */
  value: z.string().min(1).max(64),
  label: z.string().min(1).max(200),
});
export type ProposalInteractionOption = z.infer<typeof ProposalInteractionOptionSchema>;

export const ProposalInteractionSchema = z.discriminatedUnion('type', [
  /** 多选过滤：options.value 是 args[key]（数组）的下标，批准时只保留勾选的条目 */
  z.object({
    type: z.literal('multiFilter'),
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(100),
    options: z.array(ProposalInteractionOptionSchema).min(1).max(50),
  }),
  /** 单选：批准时把选中 option.value 写进 args[key] */
  z.object({
    type: z.literal('single'),
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(100),
    options: z.array(ProposalInteractionOptionSchema).min(1).max(20),
  }),
  /** 文本：批准时把用户输入写进 args[key]（服务端按 maxLength 截验后再过 zod 复验） */
  z.object({
    type: z.literal('text'),
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(100),
    placeholder: z.string().max(100).optional(),
    maxLength: z.number().int().min(1).max(2000).default(500),
  }),
]);
export type ProposalInteraction = z.infer<typeof ProposalInteractionSchema>;

/** 批准时用户提交的交互结果；形状由提案自己的 interaction 决定，服务端逐型校验 */
export const AgentProposalResolutionSchema = z.object({
  /** multiFilter：选中的 option.value 列表 */
  selected: z.array(z.string().max(64)).max(64).optional(),
  /** single / text：选中值或输入文本 */
  value: z.string().max(2000).optional(),
});
export type AgentProposalResolution = z.infer<typeof AgentProposalResolutionSchema>;

/** 写操作提案（对外）：args 为工具入参的原始 JSON，确认时由服务端用工具 zod schema 复验 */
export const AgentProposalDtoSchema = z.object({
  id: z.string(),
  runId: z.string().nullable(),
  conversationId: z.string().nullable(),
  agentKey: z.string(),
  toolKey: z.string(),
  summary: z.string(),
  status: AgentProposalStatusSchema,
  args: z.unknown(),
  appliedResult: z.unknown().nullable(),
  errorMessage: z.string().nullable(),
  /** 批准时可做的交互（选择 / 输入）；null = 只能整条批 / 拒 */
  interaction: ProposalInteractionSchema.nullable().optional(),
  expiresAt: DateTimeStringSchema.nullable(),
  createdAt: DateTimeStringSchema,
  updatedAt: DateTimeStringSchema,
});
export type AgentProposalDto = z.infer<typeof AgentProposalDtoSchema>;

/** 拒绝提案时可选附一句理由，仅落审计不参与业务写入 */
export const AgentProposalDecisionInputSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type AgentProposalDecisionInput = z.infer<typeof AgentProposalDecisionInputSchema>;

/** 批准提案：可选携带交互结果（选择项 / 输入文本），服务端合并进 args 后再复验执行 */
export const AgentProposalApproveInputSchema = z.object({
  resolution: AgentProposalResolutionSchema.optional(),
});
export type AgentProposalApproveInput = z.infer<typeof AgentProposalApproveInputSchema>;

export const AgentRunDtoSchema = z.object({
  id: z.string(),
  conversationId: z.string().nullable(),
  status: AgentRunStatusSchema,
  /**
   * 用户本轮消息（当气泡用）：不截到 500 字，但受 `maxMessageLength` 约束；不含系统 prompt。
   */
  inputPreview: z.string(),
  /**
   * 助手本轮正文全文。会话回放直接读它，而不是去解 LangGraph 的 checkpoint JSON ——
   * 那是 SDK 的内部序列化格式，不该放进对外契约。
   */
  answer: z.string(),
  usage: AgentRunUsageSchema,
  errorCode: z.string().nullable(),
  /** 面向用户可读的失败说明；内部堆栈不出库不出接口 */
  errorMessage: z.string().nullable(),
  /** 本轮提问附带的图片：历史回放里用户气泡要一起画出来 */
  attachments: z.array(AgentAttachmentDtoSchema),
  startedAt: DateTimeStringSchema,
  finishedAt: DateTimeStringSchema.nullable(),
});
export type AgentRunDto = z.infer<typeof AgentRunDtoSchema>;

/** 带步骤与提案的 run（GET /conversations/:id 的步骤回放用） */
export const AgentRunWithStepsDtoSchema = AgentRunDtoSchema.extend({
  steps: z.array(AgentStepDtoSchema),
  proposals: z.array(AgentProposalDtoSchema),
});
export type AgentRunWithStepsDto = z.infer<typeof AgentRunWithStepsDtoSchema>;

/** 会话列表项：不含消息体，只够渲染一条可点击的历史 */
export const AgentConversationSummaryDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: DateTimeStringSchema,
  updatedAt: DateTimeStringSchema,
  runCount: z.number().int(),
  /** 最近一次 run 的状态，用于标出「这条还在跑 / 失败了」 */
  lastStatus: AgentRunStatusSchema.nullable(),
});
export type AgentConversationSummaryDto = z.infer<typeof AgentConversationSummaryDtoSchema>;

/**
 * GET /api/agents/conversations 查询参数。
 *
 * 会话列表按 updatedAt 倒序 + 游标分页（侧栏滚动加载）：
 * 活跃会话的 updatedAt 会随提问推进，OFFSET 分页在滚动途中会漂出重复行，
 * 游标（上一页最后一条的 id）配合 id 次序键才能稳定续页。
 */
export const AgentConversationListQuerySchema = z.object({
  /** 标题关键词（标题取首条提问的截断，搜标题即搜「问过什么」） */
  q: z.string().trim().max(100).optional(),
  /** 上一页最后一条会话 id；省略 = 第一页 */
  cursor: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AgentConversationListQuery = z.infer<typeof AgentConversationListQuerySchema>;

export const AgentConversationListDtoSchema = z.object({
  items: z.array(AgentConversationSummaryDtoSchema),
  total: z.number().int(),
  /** 下一页游标；null = 已到底 */
  nextCursor: z.string().nullable(),
});
export type AgentConversationListDto = z.infer<typeof AgentConversationListDtoSchema>;

/**
 * 会话详情：runs 按时间正序，前端按 run 还原「用户问 → 主智能体答 → 工具轨迹」。
 * 正文一律取自自己库里的 `agent_runs`（inputPreview + answer）而不是 LangGraph 的 checkpoint：
 * 那是 SDK 的内部序列化格式，不该成为回放数据的来源。
 */
export const AgentConversationDetailDtoSchema = z.object({
  conversation: AgentConversationSummaryDtoSchema,
  runs: z.array(AgentRunWithStepsDtoSchema),
  /**
   * 这条会话当前使用的模型配置；null = 跟随「设置 → AI 模型」里的默认模型。
   *
   * 放在详情顶层而不是 summary 里：列表项只够画一条可点击的历史，不必带模型；
   * 而模型是「这条会话用谁回答」的属性，切换会话时前端要拿它初始化选择器。
   */
  modelConfigId: z.string().nullable(),
});
export type AgentConversationDetailDto = z.infer<typeof AgentConversationDetailDtoSchema>;

/**
 * PATCH /agents/conversations/:id/model 的入参与返回。
 *
 * 字段必填（可显式为 null）：null 与「不传」语义不同 ——
 * null = 改回跟随默认模型，不传 = 这次不改。
 */
export const UpdateAgentConversationModelInputSchema = z.object({
  modelConfigId: z.string().min(1).max(64).nullable(),
});
export type UpdateAgentConversationModelInput = z.infer<typeof UpdateAgentConversationModelInputSchema>;

export const AgentConversationModelDtoSchema = z.object({
  modelConfigId: z.string().nullable(),
});
export type AgentConversationModelDto = z.infer<typeof AgentConversationModelDtoSchema>;

/**
 * PATCH /agents/conversations/:id/title 的入参与返回。
 *
 * 标题默认取首条提问的截断，用户可以改成任何自己想看的名字。
 * - 允许留空：留空 = 「未命名会话」，比悄悄退回首条提问更诚实（用户会以为编辑没生效）；
 * - 换行与连续空白压成空格：标题在侧栏与页头都是单行展示，塞进换行会把布局撑乱。
 */
export const UpdateAgentConversationTitleInputSchema = z.object({
  title: z
    .string()
    .max(200)
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .refine((value) => value.length <= 120, { message: "标题最多 120 个字符" }),
});
export type UpdateAgentConversationTitleInput = z.infer<typeof UpdateAgentConversationTitleInputSchema>;

export const AgentConversationTitleDtoSchema = z.object({
  title: z.string(),
});
export type AgentConversationTitleDto = z.infer<typeof AgentConversationTitleDtoSchema>;

/** GET /api/agents/usage：当日 token 消耗与剩余额度（按 Asia/Shanghai 日历日） */
export const AgentUsageDtoSchema = z.object({
  /** 统计口径的日历日 YYYY-MM-DD（Asia/Shanghai），与每日记录同一口径 */
  date: z.string(),
  tokensIn: z.number().int(),
  tokensOut: z.number().int(),
  totalTokens: z.number().int(),
  runs: z.number().int(),
  failedRuns: z.number().int(),
  dailyTokenLimit: z.number().int(),
  remainingTokens: z.number().int(),
  pendingProposals: z.number().int(),
});
export type AgentUsageDto = z.infer<typeof AgentUsageDtoSchema>;

/**
 * 用户级 token 预算设置（GET /api/agent-budget）。
 *
 * 智能体走 BYO Key（用户的 LlmModelConfig），token 费用由用户自担，
 * 所以单次预算与日额度允许用户任意自定义（正整数即可，不设上限、不设区间）。
 * 生效值 = 用户值 ?? 站点默认；站点默认由管理后台或 env 引导。
 */
export const AgentBudgetSettingsDtoSchema = z.object({
  /** 用户自定义值；null = 未设置，跟随站点默认 */
  tokenBudget: z.number().int().nullable(),
  dailyTokenLimit: z.number().int().nullable(),
  /** 按上面规则算出的当前生效值，与 run 时服务端口径一致 */
  effective: z.object({
    tokenBudget: z.number().int(),
    dailyTokenLimit: z.number().int(),
  }),
  /** 站点默认值（管理后台可配，未配则等于 AGENT_LIMITS 默认）；用户未自定义时生效 */
  siteDefaults: z.object({
    tokenBudget: z.number().int(),
    dailyTokenLimit: z.number().int(),
  }),
});
export type AgentBudgetSettingsDto = z.infer<typeof AgentBudgetSettingsDtoSchema>;

/** PATCH /api/agent-budget：字段省略 = 不修改；null = 清除自定义、跟随站点默认 */
export const UpdateAgentBudgetInputSchema = z
  .object({
    tokenBudget: AgentTokenAmountSchema.optional(),
    dailyTokenLimit: AgentTokenAmountSchema.optional(),
  })
  .refine((value) => value.tokenBudget !== undefined || value.dailyTokenLimit !== undefined, {
    message: '至少提交一个字段',
  });
export type UpdateAgentBudgetInput = z.infer<typeof UpdateAgentBudgetInputSchema>;
