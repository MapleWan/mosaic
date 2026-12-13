import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import {
  AdminUpdateAboutInputSchema,
  AdminUpdateSiteSettingsInputSchema,
  type AdminSiteSettingsDto,
  type AdminUpdateAboutInput,
  type AdminUpdateSiteSettingsInput,
} from '@maple/shared';
import { AdminAuthGuard } from '../../common/admin-auth/admin-auth.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { SettingsService, type AboutDto } from '../settings/settings.service.js';

/**
 * 站点设置 / About 写入（自主站迁移而来）：
 * 读写逻辑整体复用 SettingsService，仅换管理员守卫。
 * 设置读写走 Admin 版 DTO：额外携带智能体预算/闸门的自定义原值与生效值，
 * 这些字段不进公开的 GET /settings（匿名访客不应看到用量配置）。
 */
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('settings')
  getSettings(): Promise<AdminSiteSettingsDto> {
    return this.settings.getAdminSettings();
  }

  @Patch('settings')
  updateSettings(
    @Body(new ZodValidationPipe(AdminUpdateSiteSettingsInputSchema))
    input: AdminUpdateSiteSettingsInput,
  ): Promise<AdminSiteSettingsDto> {
    return this.settings.updateAdminSettings(input);
  }

  @Get('about')
  getAbout(): Promise<AboutDto> {
    return this.settings.getAbout();
  }

  @Patch('about')
  updateAbout(
    @Body(new ZodValidationPipe(AdminUpdateAboutInputSchema)) input: AdminUpdateAboutInput,
  ): Promise<AboutDto> {
    return this.settings.updateAbout(input.aboutMd);
  }
}
