import { z } from 'zod';
import { DateTimeStringSchema } from './common.js';

/** 为私密文章创建分享链接；密码与有效期均可选 */
export const CreateShareInputSchema = z.object({
  password: z.string().min(4).max(100).optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});
export type CreateShareInput = z.infer<typeof CreateShareInputSchema>;

/** 分享链接管理视图；token 只对站长可见 */
export const ShareDtoSchema = z.object({
  token: z.string().min(1),
  url: z.string().min(1),
  hasPassword: z.boolean(),
  expiresAt: DateTimeStringSchema.nullable().optional(),
  createdAt: DateTimeStringSchema,
});
export type ShareDto = z.infer<typeof ShareDtoSchema>;

/** 分享入口的公开元信息（不含正文与 token） */
export const PublicShareMetaDtoSchema = z.object({
  requiresPassword: z.boolean(),
  unlocked: z.boolean(),
  expired: z.boolean(),
  revoked: z.boolean(),
  title: z.string().optional(),
});
export type PublicShareMetaDto = z.infer<typeof PublicShareMetaDtoSchema>;

/**
 * 分享密码解锁：无密码链接允许空 body，因此 password 可选。
 * preprocess 把 null / undefined 兜成 {}，保持容错。
 */
export const UnlockShareInputSchema = z.preprocess(
  (value) => value ?? {},
  z.object({
    password: z.string().min(1).max(100).optional(),
  }),
);
export type UnlockShareInput = z.infer<typeof UnlockShareInputSchema>;

/** 分享通道返回的单篇正文 */
export const SharedPostDtoSchema = z.object({
  title: z.string(),
  contentMd: z.string(),
  spaceName: z.string(),
  spaceSlug: z.string(),
  publishedAt: DateTimeStringSchema.nullable().optional(),
  tags: z.array(z.string()),
});
export type SharedPostDto = z.infer<typeof SharedPostDtoSchema>;
