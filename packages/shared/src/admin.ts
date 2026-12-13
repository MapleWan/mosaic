import { z } from 'zod';
import { DateTimeStringSchema, PostStatusSchema, VisibilitySchema } from './common.js';
import { AgentTokenAmountSchema, NullableAgentBoundIntSchema } from './agents.js';
import { SiteSettingsDtoSchema, UpdateSiteSettingsInputSchema } from './site.js';

/** 管理员登录（/admin/auth/login），字段口径与站点登录一致 */
export const AdminLoginInputSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(200),
});
export type AdminLoginInput = z.infer<typeof AdminLoginInputSchema>;

/** 当前管理员身份（GET /admin/auth/me）；未登录返回 200 + authenticated:false */
export const AdminViewerDtoSchema = z.object({
  authenticated: z.boolean(),
  admin: z
    .object({
      id: z.string(),
      username: z.string(),
    })
    .optional(),
});
export type AdminViewerDto = z.infer<typeof AdminViewerDtoSchema>;

/** 管理员改密 */
export const AdminChangePasswordInputSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});
export type AdminChangePasswordInput = z.infer<typeof AdminChangePasswordInputSchema>;

/**
 * 管理员重置站点用户密码：与「改密」不同，不校验旧密码，
 * 管理员直接指定新密码（用于用户忘记密码 / 首次交付）。
 */
export const AdminResetUserPasswordInputSchema = z.object({
  newPassword: z.string().min(8, '新密码至少 8 位').max(200, '新密码最长 200 位'),
});
export type AdminResetUserPasswordInput = z.infer<typeof AdminResetUserPasswordInputSchema>;

/** 站点用户列表查询（GET /admin/users）：分页 + 可选用户名/昵称模糊搜索 */
export const AdminUserListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  q: z.string().trim().max(64).optional(),
});
export type AdminUserListQuery = z.infer<typeof AdminUserListQuerySchema>;

/** 站点用户列表项（后台用户管理） */
export const AdminUserListItemDtoSchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string(),
  createdAt: DateTimeStringSchema,
  disabledAt: DateTimeStringSchema.nullable().optional(),
  spaceCount: z.number().int().nonnegative(),
  postCount: z.number().int().nonnegative(),
});
export type AdminUserListItemDto = z.infer<typeof AdminUserListItemDtoSchema>;

/** 后台内容列表项：带归属信息，不含正文 */
export const AdminPostListItemDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  slug: z.string(),
  status: PostStatusSchema,
  visibility: VisibilitySchema,
  spaceSlug: z.string(),
  spaceName: z.string(),
  ownerUsername: z.string(),
  publishedAt: DateTimeStringSchema.nullable().optional(),
  createdAt: DateTimeStringSchema,
  updatedAt: DateTimeStringSchema,
});
export type AdminPostListItemDto = z.infer<typeof AdminPostListItemDtoSchema>;

/** 后台文章详情：含正文（管理员可浏览私密 / 草稿） */
export const AdminPostDetailDtoSchema = AdminPostListItemDtoSchema.extend({
  contentMd: z.string(),
  summary: z.string(),
});
export type AdminPostDetailDto = z.infer<typeof AdminPostDetailDtoSchema>;

/** 后台文章列表查询：分页 + 按用户 / 空间 / 状态 / 可见性过滤 */
export const AdminPostListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  username: z.string().min(1).optional(),
  spaceSlug: z.string().min(1).optional(),
  status: PostStatusSchema.optional(),
  visibility: VisibilitySchema.optional(),
  q: z.string().max(100).optional(),
});
export type AdminPostListQuery = z.infer<typeof AdminPostListQuerySchema>;

/** 后台空间列表项 */
export const AdminSpaceItemDtoSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  visibility: VisibilitySchema,
  ownerUsername: z.string(),
  postCount: z.number().int().nonnegative(),
  createdAt: DateTimeStringSchema,
});
export type AdminSpaceItemDto = z.infer<typeof AdminSpaceItemDtoSchema>;

/** 后台 About 更新（PATCH /admin/about）：整段替换 Markdown */
export const AdminUpdateAboutInputSchema = z.object({
  aboutMd: z.string().max(100_000),
});
export type AdminUpdateAboutInput = z.infer<typeof AdminUpdateAboutInputSchema>;

/**
 * 站点级智能体预算与闸门（仅后台可见可改）。
 *
 * 每一字段 null / 省略 = 未自定义，回落 AGENT_* 环境变量引导值，再回落 AGENT_LIMITS 默认。
 * tokenBudgetCap / dailyTokenLimitCap 两项语义上作为“站点默认”：用户未在「设置 → AI」里自定义时生效；
 * 用户自定义任意正整数即可，不再受本值抦截（BYO Key、费用自担）。
 * 不进公开的 SiteSettingsDto：用量配置不该暴露给匿名访客。
 */
export const AdminAgentLimitsSchema = z.object({
  maxSteps: NullableAgentBoundIntSchema.maxSteps,
  wallClockMs: NullableAgentBoundIntSchema.wallClockMs,
  userConcurrency: NullableAgentBoundIntSchema.userConcurrency,
  globalConcurrency: NullableAgentBoundIntSchema.globalConcurrency,
  busyRetryAfterSeconds: NullableAgentBoundIntSchema.busyRetryAfterSeconds,
  tokenBudgetCap: AgentTokenAmountSchema,
  dailyTokenLimitCap: AgentTokenAmountSchema,
});
export type AdminAgentLimits = z.infer<typeof AdminAgentLimitsSchema>;

/** 后台读取（GET /admin/settings）：基础站点设置 + 自定义原值 + 当前生效值 */
export const AdminSiteSettingsDtoSchema = SiteSettingsDtoSchema.extend({
  /** 库里存的原值；null = 未自定义 */
  agentLimits: AdminAgentLimitsSchema,
  /** 按 DB → env → AGENT_LIMITS 兜底链算出的生效值，供输入框做 placeholder */
  agentDefaults: z.object({
    maxSteps: z.number().int(),
    wallClockMs: z.number().int(),
    userConcurrency: z.number().int(),
    globalConcurrency: z.number().int(),
    busyRetryAfterSeconds: z.number().int(),
    tokenBudgetCap: z.number().int(),
    dailyTokenLimitCap: z.number().int(),
  }),
});
export type AdminSiteSettingsDto = z.infer<typeof AdminSiteSettingsDtoSchema>;

/** 后台更新（PATCH /admin/settings）：agentLimits 整体替换语义，null = 清除自定义 */
export const AdminUpdateSiteSettingsInputSchema = UpdateSiteSettingsInputSchema.extend({
  agentLimits: AdminAgentLimitsSchema.partial().optional(),
});
export type AdminUpdateSiteSettingsInput = z.infer<typeof AdminUpdateSiteSettingsInputSchema>;

/** 后台概览统计 */
export const AdminStatsDtoSchema = z.object({
  users: z.number().int().nonnegative(),
  spaces: z.number().int().nonnegative(),
  posts: z.number().int().nonnegative(),
  publishedPosts: z.number().int().nonnegative(),
  invitationsPending: z.number().int().nonnegative(),
  invitationsUsed: z.number().int().nonnegative(),
});
export type AdminStatsDto = z.infer<typeof AdminStatsDtoSchema>;
