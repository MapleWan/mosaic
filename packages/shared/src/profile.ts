import { z } from 'zod';
import { SocialLinkInputSchema, SocialLinkSchema } from './site.js';
import { SpaceDtoSchema } from './spaces.js';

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
});
export type ProfileDto = z.infer<typeof ProfileDtoSchema>;

/** 公开个人主页（GET /users/:username）：只带该用户的公开空间 */
export const PublicProfileDtoSchema = ProfileDtoSchema.extend({
  createdAt: z.string(),
  spaces: z.array(SpaceDtoSchema),
});
export type PublicProfileDto = z.infer<typeof PublicProfileDtoSchema>;
