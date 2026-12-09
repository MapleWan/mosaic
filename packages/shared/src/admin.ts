import { z } from 'zod';
import { DateTimeStringSchema, PostStatusSchema, VisibilitySchema } from './common.js';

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
