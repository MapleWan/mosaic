import { Controller, Get } from '@nestjs/common';
import type { SiteSettingsDto, SitemapEntry } from '@maple/shared';
import { SettingsService, type AboutDto } from './settings.service.js';

/**
 * 主站只保留站点信息的公开读接口；站点设置 / About 的写入
 * （UpdateSiteSettingsInputSchema、aboutMd 长度上限等）已迁到 /admin/settings。
 */
@Controller()
export class SiteController {
  constructor(private readonly settings: SettingsService) {}

  /** 公开：站名 / 描述 / 社交链接 / 头像 id（同时带上 aboutMd，满足共享契约） */
  @Get('settings')
  getSettings(): Promise<SiteSettingsDto> {
    return this.settings.getSettings();
  }

  /**
   * 站点设置写入已从主站下线：站点级设置只能由管理员在 /admin/settings 修改
   * （见 AdminSettingsController）。以下废弃路由不再注册，保留注释便于回溯。
   */

  /** 公开：个人主页 Markdown / 头像 / 社交链接 */
  @Get('about')
  getAbout(): Promise<AboutDto> {
    return this.settings.getAbout();
  }

  /** 公开：只含公开空间里的公开已发布文章 */
  @Get('sitemap')
  getSitemap(): Promise<SitemapEntry[]> {
    return this.settings.getSitemap();
  }
}
