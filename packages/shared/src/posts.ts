import { VectorIconSchema } from './vector-icon.js';
import { z } from 'zod';
import {
  DateTimeStringSchema,
  PaginationQuerySchema,
  PostStatusSchema,
  SlugSchema,
  VisibilitySchema,
} from './common.js';
import { ImageDtoSchema } from './images.js';
import { PersonalRefsSchema } from './personal-knowledge.js';

/** 文章列表项里的系列引用 */
export const PostSeriesRefSchema = z.object({
  slug: SlugSchema,
  name: z.string(),
  order: z.number().int().nullable().optional(),
});
export type PostSeriesRefDto = z.infer<typeof PostSeriesRefSchema>;

/** 文章列表项里的封面图引用（前端拼 /api/images/{id}） */
export const PostCoverImageRefSchema = z.object({
  id: z.string(),
  width: z.number().int(),
  height: z.number().int(),
});
export type PostCoverImageRefDto = z.infer<typeof PostCoverImageRefSchema>;

/** 文章列表项；匿名响应中不会出现 draft 或 private 记录 */
export const PostListItemDtoSchema = z.object({
  id: z.string(),
  slug: SlugSchema,
  title: z.string(),
  summary: z.string(),
  spaceSlug: SlugSchema,
  spaceName: z.string(),
  spaceIcon: VectorIconSchema.nullable().optional(),
  visibility: VisibilitySchema,
  status: PostStatusSchema,
  tags: z.array(z.string()),
  series: PostSeriesRefSchema.nullable().optional(),
  coverImage: PostCoverImageRefSchema.nullable().optional(),
  publishedAt: DateTimeStringSchema.nullable().optional(),
  createdAt: DateTimeStringSchema,
  updatedAt: DateTimeStringSchema,
  /** 当前访问者是否为所在空间 owner（编辑 / 分享 / 可见性入口） */
  canManage: z.boolean().optional(),
  /** 作者信息：仅首页聚合 feed 返回，空间内列表省略 */
  authorUsername: z.string().optional(),
  authorDisplayName: z.string().optional(),
});
export type PostListItemDto = z.infer<typeof PostListItemDtoSchema>;

/** 详情页上一篇 / 下一篇的最小摘要 */
export const PostNeighborDtoSchema = z.object({
  /** 可选追加字段：便于前端以后按 id 预取，老代码只用 slug 也不受影响 */
  id: z.string().optional(),
  slug: SlugSchema,
  title: z.string(),
});
export type PostNeighborDto = z.infer<typeof PostNeighborDtoSchema>;

/**
 * 文章详情：列表字段 + Markdown 正文 + 上下篇 + 阅读量。
 *
 * viewCount 只在详情回给客户端，列表/feed/搜索都不带——避免“数字谁量级”
 * 的社交比较压力影响写作定位，同时少一个给列表页带来的回传开销。
 * 旧版 API 未上线 viewCount 时，前端可选读取并退化不展示。
 */
export const PostDetailDtoSchema = PostListItemDtoSchema.extend({
  contentMd: z.string(),
  prev: PostNeighborDtoSchema.nullable(),
  next: PostNeighborDtoSchema.nullable(),
  viewCount: z.number().int().nonnegative().optional(),
});
export type PostDetailDto = z.infer<typeof PostDetailDtoSchema>;

/**
 * 匿名访客去重用的浏览器标识 Cookie。
 * 由文章页客户端生成（随机 UUID，一年有效），API 只存其哈希不落原值。
 */
export const POST_VIEW_VISITOR_COOKIE = 'maple_vid';

/** 记录一次阅读的响应：最新累计阅读量 + 本次是否真的计入 */
export const PostViewResultSchema = z.object({
  viewCount: z.number().int().nonnegative(),
  counted: z.boolean(),
});
export type PostViewResultDto = z.infer<typeof PostViewResultSchema>;

/** 正文单篇上限（字符数）：约 2M 字符，覆盖长文与内嵌 base64；超过返回 400 */
export const MAX_POST_CONTENT_LENGTH = 2_000_000;

/**
 * 新建 / 更新共用的字段定义，**不含任何默认值**。
 *
 * 更新 schema 必须从这份基座派生：zod 的 .partial() 只是把字段包成 optional，
 * 字段自带的 .default() 在「键缺失」时依然会补值——于是 PATCH { status: 'published' }
 * 会被补成 contentMd: '' 并写库，正文被清空（数据丢失）。
 * 因此默认值只允许出现在 CreatePostInputSchema 上。
 */
const PostInputFieldsSchema = z.object({
  title: z.string().min(1).max(200),
  slug: SlugSchema.optional(),
  summary: z.string().max(500).optional(),
  contentMd: z.string().max(MAX_POST_CONTENT_LENGTH),
  visibility: VisibilitySchema,
  status: PostStatusSchema,
  seriesId: z.string().nullable().optional(),
  seriesOrder: z.number().int().min(0).nullable().optional(),
  tagIds: z.array(z.string().min(1)).optional(),
  tagNames: z.array(z.string().min(1).max(50)).optional(),
  coverImageId: z.string().nullable().optional(),
});

/** 新建文章。正文允许空字符串（草稿）；默认 draft + private，需显式选择后才发布 */
export const CreatePostInputSchema = PostInputFieldsSchema.extend({
  contentMd: z.string().max(MAX_POST_CONTENT_LENGTH).default(''),
  visibility: VisibilitySchema.default('private'),
  status: PostStatusSchema.default('draft'),
  // 新文章可以先选资料，首存时与文章同事务落库。关联信息永不进入文章 DTO。
  references: PersonalRefsSchema.optional(),
});
export type CreatePostInput = z.infer<typeof CreatePostInputSchema>;

/**
 * 更新文章：字段全部可选，语义是「未提供 = 不修改」。
 * 派生自无默认值的基座，parse 结果里不会凭空多出未提交的键。
 */
export const UpdatePostInputSchema = PostInputFieldsSchema.partial();
export type UpdatePostInput = z.infer<typeof UpdatePostInputSchema>;

/**
 * 自动保存：带 updatedAt 做乐观并发，冲突返回 409。
 *
 * 语义同样是「未提供 = 不修改」。前端目前只提交 contentMd（只有正文会自动保存），
 * title / summary 保留在这里是因为旧客户端可能还在带它们，服务端兼容处理。
 */
export const AutosaveInputSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  summary: z.string().max(500).optional(),
  contentMd: z.string().max(MAX_POST_CONTENT_LENGTH).optional(),
  updatedAt: DateTimeStringSchema,
});
export type AutosaveInput = z.infer<typeof AutosaveInputSchema>;

/** 一键切换可见性 */
export const VisibilityInputSchema = z.object({
  visibility: VisibilitySchema,
});
export type VisibilityInput = z.infer<typeof VisibilityInputSchema>;

/**
 * 把文章迁移到另一个空间。
 *
 * 迁移的连带影响由服务端统一处理，前端只表达「搬到哪去」：
 * - slug 在空间内唯一（@@unique([spaceId, slug])），目标空间已有同名文章时重新分配；
 * - 系列属于空间，迁移后原系列归属失效；
 * - 标签按名字在目标空间重建（同名的复用目标空间已有标签）；
 * - 封面图跟随文章换空间（图片库按空间筛选，匿名可读性也跟着空间走）。
 *
 * 分享链接与文章解绑（ShareLink 关联 postId），迁移后仍然可用。
 */
export const MovePostToSpaceInputSchema = z.object({
  targetSpaceId: z.string().min(1),
});
export type MovePostToSpaceInput = z.infer<typeof MovePostToSpaceInputSchema>;

/** 单次批量归集系列的文章数上限（与列表 pageSize 上限对齐） */
export const MAX_BULK_SERIES_IDS = 50;

/**
 * 批量加入 / 移出系列。
 *
 * - seriesId = null 表示批量移出（同时清空 seriesOrder）；
 * - startOrder 提供时按 ids 顺序依次编号，未提供则留空，
 *   系列详情页会回退到「发布时间升序」；
 * - ids 的顺序即编号顺序，服务端在同一事务内逐篇校验归属空间，
 *   任一篇不合法整批失败，不留半更新状态。
 */
export const AssignSeriesInputSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(MAX_BULK_SERIES_IDS),
  seriesId: z.string().nullable(),
  startOrder: z.number().int().min(1).max(10_000).optional(),
});
export type AssignSeriesInput = z.infer<typeof AssignSeriesInputSchema>;

/** 批量归集结果：实际写入的文章数（已去重） */
export const AssignSeriesResultDtoSchema = z.object({
  updated: z.number().int().nonnegative(),
});
export type AssignSeriesResultDto = z.infer<typeof AssignSeriesResultDtoSchema>;

/** 文章列表查询：分页 + 标签 / 系列 / 状态过滤 */
export const PostListQuerySchema = PaginationQuerySchema.extend({
  tagSlug: z.string().min(1).optional(),
  seriesSlug: z.string().min(1).optional(),
  status: PostStatusSchema.optional(),
  visibility: VisibilitySchema.optional(),
  /** 只看尚未归属任何系列的文章（批量挑选弹层用）；只做收窄，不放宽可见性 */
  noSeries: z.enum(['true', 'false']).optional(),
});
export type PostListQuery = z.infer<typeof PostListQuerySchema>;

/**
 * 首页聚合 feed 查询：分页 + 可选作者用户名过滤（个人主页复用同一入口）。
 * author 口径与注册用户名一致：小写字母 / 数字 / 中间单连字符。
 */
export const FeedQuerySchema = PaginationQuerySchema.extend({
  author: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '作者用户名格式不合法')
    .optional(),
});
export type FeedQuery = z.infer<typeof FeedQuerySchema>;

/** 单日活动查询里一次最多回多少条（智能体生成日志用，不需要翻页） */
export const MAX_POST_ACTIVITY_ITEMS = 30;

/**
 * 某一天的文章活动（智能体生成每日日志的素材）：
 * 只含当前用户自己空间里当天有变动的文章，不回正文全文，只给短摘录。
 */
export const PostActivityItemDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  slug: SlugSchema,
  spaceSlug: SlugSchema,
  status: PostStatusSchema,
  visibility: VisibilitySchema,
  updatedAt: DateTimeStringSchema,
  publishedAt: DateTimeStringSchema.nullable(),
  /** 当天新发布（publishedAt 落在同一天）；否则只是修改过 */
  publishedToday: z.boolean(),
  /** 摘要或正文开头的短摘录，仅供模型组织语言，不是完整内容 */
  excerpt: z.string(),
});
export type PostActivityItemDto = z.infer<typeof PostActivityItemDtoSchema>;

export const PostActivityDtoSchema = z.object({
  /** 统计口径的日历日 YYYY-MM-DD（Asia/Shanghai，服务端给出） */
  day: z.string(),
  items: z.array(PostActivityItemDtoSchema),
});
export type PostActivityDto = z.infer<typeof PostActivityDtoSchema>;

/**
 * 智能体深读单篇文章时，一次最多回多少字符正文。
 *
 * 上限不是「模型能吃多少」，而是「一轮工具结果能占掉多少上下文」：
 * 管家的 maxContextChars 是 24000，一次吐 8000 字已经占掉三分之一，
 * 再大就会把同轮其它工具结果和对话历史挤出去。读长文靠游标多次调用。
 */
export const MAX_AGENT_POST_CONTENT_CHARS = 8_000;

/** 省略 maxChars 时的窗口大小：与只读工具的默认结果预算同量级，避免一次读太多 */
export const DEFAULT_AGENT_POST_CONTENT_CHARS = 4_000;

/**
 * 单篇文章的正文片段（智能体深读用）。
 *
 * 与 PostActivityItem 的分工：那边是「今天动了哪几篇」的批量素材，只有短摘录；
 * 这里给某一篇的 Markdown 原文，但只给一个字符窗口 —— 所以必须同时回
 * totalChars / from / nextFrom，模型才知道自己是读完了还是该继续翻。
 */
export const PostContentDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  slug: SlugSchema,
  spaceSlug: SlugSchema,
  status: PostStatusSchema,
  visibility: VisibilitySchema,
  updatedAt: DateTimeStringSchema,
  publishedAt: DateTimeStringSchema.nullable(),
  summary: z.string(),
  /** 本次返回的 Markdown 原文片段，从 from 起最多 maxChars 个字符 */
  content: z.string(),
  /** 正文总字符数（Markdown 原文口径，不是渲染后） */
  totalChars: z.number().int().nonnegative(),
  /** 本次片段的起始下标 */
  from: z.number().int().nonnegative(),
  /** 下一窗口的起始下标；null = 已经读到末尾 */
  nextFrom: z.number().int().nonnegative().nullable(),
});
export type PostContentDto = z.infer<typeof PostContentDtoSchema>;

/** 智能体按标题找文章时一次最多回多少条 */
export const MAX_POST_SEARCH_ITEMS = 20;
/**
 * 按标题 / 摘要关键词找自己的文章（智能体 posts.search）。
 *
 * 它是 posts.read 的前置：listActivity 只看当天动过的文章，用户说「我那篇讲 X 的」
 * 时模型常常既没 id 也没 slug，只能先把候选捞出来。候选必须带 excerpt，
 * 否则同名的几篇模型无从选择。
 */
export const PostSearchItemDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  slug: SlugSchema,
  spaceSlug: SlugSchema,
  status: PostStatusSchema,
  visibility: VisibilitySchema,
  updatedAt: DateTimeStringSchema,
  publishedAt: DateTimeStringSchema.nullable(),
  /** 摘要或正文开头的短摘录，用来看候选是不是用户指的那篇 */
  excerpt: z.string(),
});
export type PostSearchItemDto = z.infer<typeof PostSearchItemDtoSchema>;

export const PostSearchDtoSchema = z.object({
  /** 服务端 trim 后实际用于匹配的关键词 */
  query: z.string(),
  /** 命中的总条数（可能大于 items.length，此时 items 只截了前若干条） */
  total: z.number().int().nonnegative(),
  items: z.array(PostSearchItemDtoSchema),
});
export type PostSearchDto = z.infer<typeof PostSearchDtoSchema>;

/** 智能体列某空间文章时一次最多回多少条（口径同 search：给列表不给全文） */
export const MAX_POST_LIST_ITEMS = 30;

/**
 * 某个空间里的文章列表（智能体 posts.list）。
 *
 * 存在的理由：用户在空间首页 / 标签页提问时，search 要求关键词、listActivity 只看当天，
 * 模型对「这个空间有什么」完全是盲区。条目结构复用 PostSearchItem（含 excerpt），
 * 归属口径也一致：只列自己拥有的空间，查不到一律 404。
 */
export const PostListDtoSchema = z.object({
  /** 服务端确认过的空间 slug；省略 spaceSlug 查全部空间时这里回条目各自的空间 */
  spaceSlug: SlugSchema.nullable(),
  /** 本次生效的标签过滤；null = 未过滤 */
  tag: z.string().nullable(),
  /** 命中的总条数（可能大于 items.length） */
  total: z.number().int().nonnegative(),
  items: z.array(PostSearchItemDtoSchema),
});
export type PostListDto = z.infer<typeof PostListDtoSchema>;

// ---------------------------------------------------------------------------
// AI 辅助写作 · 摘要生成
// ---------------------------------------------------------------------------

/**
 * AI 摘要请求 body 的传输上限（约 64k tokens）。
 *
 * 只是网络层护栏，不是业务截断——真正的截断在服务端按模型 contextWindow 精调（预留
 * system prompt + 输出 + tokenizer 误差）。定这个值的依据：主流最小窗口（qwen-max 32k）
 * 也能一次装下，再大对小窗口模型就是纯浪费流量；对大窗口模型（claude 200k / minimax
 * 245k）后端会自动放宽到实际窗口。
 */
export const MAX_AI_SUMMARIZE_INPUT_CHARS = 128_000;
/** 摘要输出上限，与 meta.summary 输入框对齐 */
export const MAX_AI_SUMMARY_OUTPUT_CHARS = 500;

/**
 * 编辑器「用 AI 生成」按钮提交的载荷：直接用当前编辑器正文，不要求先保存。
 * 服务端只负责鉴权 + 调模型，不查库、不落库。
 */
export const SummarizePostInputSchema = z.object({
  title: z.string().min(1).max(200),
  contentMd: z.string().min(1).max(MAX_AI_SUMMARIZE_INPUT_CHARS),
  /** 省略 = 用当前用户 isDefault 的模型；无默认时后端 503 */
  modelConfigId: z.string().min(1).optional(),
});
export type SummarizePostInput = z.infer<typeof SummarizePostInputSchema>;

/** 摘要生成结果 + 用于展示「by xxx」的模型元信息 */
export const SummarizePostResultDtoSchema = z.object({
  summary: z.string().max(MAX_AI_SUMMARY_OUTPUT_CHARS),
  model: z.object({
    id: z.string(),
    displayName: z.string(),
    provider: z.string(),
  }),
});
export type SummarizePostResultDto = z.infer<typeof SummarizePostResultDtoSchema>;

// ---------------------------------------------------------------------------
// AI 辅助写作 · URL 别名 + 标签生成
// ---------------------------------------------------------------------------

/**
 * 生成别名与标签时提交的正文上限。
 *
 * 比摘要生成小一个量级：别名与标签只需要「文章讲什么」这一层信息，
 * 传全文对模型是浪费，对小窗口模型（qwen-max 32k）更可能挤爆预算。
 */
export const MAX_AI_METADATA_INPUT_CHARS = 16_000;
/** 一次最多返回多少个标签 */
export const MAX_AI_METADATA_TAGS = 6;
/** 单个标签名长度上限，与 CreatePostInputSchema.tagNames 对齐 */
export const MAX_AI_METADATA_TAG_LENGTH = 50;

/**
 * 编辑器「用 AI 生成」提交给别名/标签端点的载荷。
 *
 * 与摘要一样直接用当前编辑器内容，不要求先保存；服务端只鉴权 + 调模型，不落库。
 */
export const AiMetadataInputSchema = z.object({
  title: z.string().min(1).max(200),
  /** 当前编辑区正文；为空时只依据标题生成 */
  contentMd: z.string().max(MAX_AI_METADATA_INPUT_CHARS),
  /** 当前空间已有标签名：提示模型优先复用，避免标签碎片化 */
  existingTags: z
    .array(z.string().min(1).max(MAX_AI_METADATA_TAG_LENGTH))
    .max(100)
    .optional(),
  /** 省略 = 用当前用户 isDefault 的模型；无默认时后端 503 */
  modelConfigId: z.string().min(1).optional(),
});
export type AiMetadataInput = z.infer<typeof AiMetadataInputSchema>;

/**
 * 别名与标签的候选结果。
 *
 * slug 已在服务端归一化为 SlugSchema 合法的形态（小写字母数字 + 单连字符）；
 * 空间内重名由保存路径的服务端逻辑追加后缀，这里不做唯一性判断。
 */
export const AiMetadataResultDtoSchema = z.object({
  slug: SlugSchema,
  tags: z.array(z.string().min(1).max(MAX_AI_METADATA_TAG_LENGTH)).max(MAX_AI_METADATA_TAGS),
  model: z.object({
    id: z.string(),
    displayName: z.string(),
    provider: z.string(),
  }),
});
export type AiMetadataResultDto = z.infer<typeof AiMetadataResultDtoSchema>;

// ---------------------------------------------------------------------------
// AI 辅助写作 · 文生图封面
// ---------------------------------------------------------------------------

/** 封面提示词里「风格要求」的长度上限：只是补充说明，不是完整 prompt */
export const MAX_AI_COVER_HINT_CHARS = 200;

/**
 * 编辑器「AI 生成封面」提交的载荷。
 *
 * 与摘要 / 元信息同构：直接用当前编辑器内容，不要求先保存。
 * 差别在于生图有真实成本（约 0.03 元起/张），且结果会转存进图片库
 * （MiniMax 回的是约 24h 失效的临时链接，不能直接当封面存）；
 * 是否采纳为封面仍由用户决定，服务端不写 posts 表。
 */
export const AiCoverInputSchema = z.object({
  title: z.string().min(1).max(200),
  /** 当前编辑器摘要；为空时只依据标题构图 */
  summary: z.string().max(MAX_AI_SUMMARY_OUTPUT_CHARS).optional(),
  /** 风格补充说明（如「水彩风」「换个构图」），拼接进生图提示词 */
  hint: z.string().max(MAX_AI_COVER_HINT_CHARS).optional(),
  /** 生成的封面归到哪个空间（图片库按空间筛选）；省略 = 未归类 */
  spaceId: z.string().min(1).optional(),
});
export type AiCoverInput = z.infer<typeof AiCoverInputSchema>;

/**
 * 封面生成结果：已转存图片库的图片 + 用于展示「by xxx」的模型元信息。
 * image.url 是同源 API 代理路径，可直接写进 meta.cover。
 */
export const AiCoverResultDtoSchema = z.object({
  image: ImageDtoSchema,
  model: z.object({
    id: z.string(),
    displayName: z.string(),
    provider: z.string(),
  }),
});
export type AiCoverResultDto = z.infer<typeof AiCoverResultDtoSchema>;
