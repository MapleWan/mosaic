import { z } from 'zod';
import { SlugSchema } from './common.js';
import { SocialLinkInputSchema, SocialLinkSchema } from './site.js';
import { SpaceDtoSchema } from './spaces.js';

/**
 * 首页默认打开的页面：
 * - site：站点主页（社区动态 feed）
 * - space：我的默认空间
 * - journal：每日记录
 */
export const HomeViewSchema = z.enum(['site', 'space', 'journal']);
export type HomeView = z.infer<typeof HomeViewSchema>;

/** 默认空间摘要（只带定位与展示需要的字段） */
export const DefaultSpaceSchema = z.object({
  id: z.string(),
  slug: SlugSchema,
  name: z.string(),
});
export type DefaultSpaceDto = z.infer<typeof DefaultSpaceSchema>;

/**
 * 用户个人资料更新（PATCH 语义：未提供 = 不修改）。
 * 刻意不带任何 .default()，避免 zod partial 默认值问题在写入侧复现。
 */
export const UpdateProfileInputSchema = z.object({
  displayName: z.string().max(80).optional(),
  bio: z.string().max(300).optional(),
  aboutMd: z.string().max(100_000).optional(),
  avatarImageId: z.string().nullable().optional(),
  socialLinks: z.array(SocialLinkInputSchema).max(20).optional(),
  /** 默认空间 id（必须是自己拥有的空间）；null 表示取消默认 */
  defaultSpaceId: z.string().nullable().optional(),
  /** 首页默认打开的页面 */
  homeView: HomeViewSchema.optional(),
  journalAutoOpen: z.boolean().optional(),
});
export type UpdateProfileInput = z.infer<typeof UpdateProfileInputSchema>;

/** 自己的资料（GET /profile，SessionGuard） */
export const ProfileDtoSchema = z.object({
  username: z.string(),
  displayName: z.string(),
  bio: z.string(),
  aboutMd: z.string(),
  avatarImageId: z.string().nullable().optional(),
  socialLinks: z.array(SocialLinkSchema),
  /** 当前默认空间（未设置或已被删除时为 null） */
  defaultSpace: DefaultSpaceSchema.nullable(),
  /** 首页默认打开的页面 */
  homeView: HomeViewSchema,
  journalAutoOpen: z.boolean(),
});
export type ProfileDto = z.infer<typeof ProfileDtoSchema>;

/**
 * 公开个人主页（GET /users/:username）：只带该用户的公开空间。
 * 默认空间与首页视图属于私有偏好，不随公开主页外泄。
 */
export const PublicProfileDtoSchema = ProfileDtoSchema.omit({
  defaultSpace: true,
  homeView: true,
  journalAutoOpen: true,
}).extend({
  createdAt: z.string(),
  spaces: z.array(SpaceDtoSchema),
});
export type PublicProfileDto = z.infer<typeof PublicProfileDtoSchema>;
