import { z } from 'zod';
import { DateTimeStringSchema } from './common.js';

/** 社交链接 */
export const SocialLinkSchema = z.object({
  label: z.string().min(1).max(40),
  url: z.string().min(1).max(500),
});
export type SocialLinkDto = z.infer<typeof SocialLinkSchema>;

/** 站点设置（单行记录） */
export const SiteSettingsDtoSchema = z.object({
  siteTitle: z.string(),
  siteDescription: z.string(),
  aboutMd: z.string(),
  avatarImageId: z.string().nullable().optional(),
  socialLinks: z.array(SocialLinkSchema),
});
export type SiteSettingsDto = z.infer<typeof SiteSettingsDtoSchema>;

/** 更新站点设置：字段全部可选 */
export const UpdateSiteSettingsInputSchema = z.object({
  siteTitle: z.string().min(1).max(100).optional(),
  siteDescription: z.string().max(300).optional(),
  aboutMd: z.string().optional(),
  avatarImageId: z.string().nullable().optional(),
  socialLinks: z.array(SocialLinkSchema).max(20).optional(),
});
export type UpdateSiteSettingsInput = z.infer<typeof UpdateSiteSettingsInputSchema>;

/** sitemap 条目，只包含公开文章与公开页面 */
export const SitemapEntrySchema = z.object({
  url: z.string().min(1),
  lastModified: DateTimeStringSchema,
});
export type SitemapEntry = z.infer<typeof SitemapEntrySchema>;
