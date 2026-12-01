import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import {
  UpdateSiteSettingsInputSchema,
  type SiteSettingsDto,
  type SitemapEntry,
  type UpdateSiteSettingsInput,
} from '@maple/shared';
import { z } from 'zod';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { SettingsService, type AboutDto } from './settings.service.js';

/**
 * PATCH /settings 与共享契约保持一致（含可选 aboutMd），
 * 只为 aboutMd 补上与 /about 相同的长度上限，避免两条路径校验不一致。
 */
const UpdateSiteProfileInputSchema = UpdateSiteSettingsInputSchema.extend({
  aboutMd: z.string().max(200_000).optional(),
});
type UpdateAboutInput = { aboutMd: string };
const UpdateAboutInputSchema = z.object({ aboutMd: z.string().max(200_000) });

@Controller()
export class SiteController {
  constructor(private readonly settings: SettingsService) {}

  /** 公开：站名 / 描述 / 社交链接 / 头像 id（同时带上 aboutMd，满足共享契约） */
  @Get('settings')
  getSettings(): Promise<SiteSettingsDto> {
    return this.settings.getSettings();
  }

  /** 仅站长 */
  @Patch('settings')
  @UseGuards(SessionGuard)
  updateSettings(
    @Body(new ZodValidationPipe(UpdateSiteProfileInputSchema)) input: UpdateSiteSettingsInput,
  ): Promise<SiteSettingsDto> {
    return this.settings.updateSettings(input);
  }

  /** 公开：个人主页 Markdown / 头像 / 社交链接 */
  @Get('about')
  getAbout(): Promise<AboutDto> {
    return this.settings.getAbout();
  }

  /** 仅站长 */
  @Patch('about')
  @UseGuards(SessionGuard)
  updateAbout(
    @Body(new ZodValidationPipe(UpdateAboutInputSchema)) input: UpdateAboutInput,
  ): Promise<AboutDto> {
    return this.settings.updateAbout(input.aboutMd);
  }

  /** 公开：只含公开空间里的公开已发布文章 */
  @Get('sitemap')
  getSitemap(): Promise<SitemapEntry[]> {
    return this.settings.getSitemap();
  }
}
