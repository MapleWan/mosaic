import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import {
  AdminUpdateAboutInputSchema,
  UpdateSiteSettingsInputSchema,
  type AdminUpdateAboutInput,
  type SiteSettingsDto,
  type UpdateSiteSettingsInput,
} from '@maple/shared';
import { AdminAuthGuard } from '../../common/admin-auth/admin-auth.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { SettingsService, type AboutDto } from '../settings/settings.service.js';

/**
 * 站点设置 / About 写入（自主站迁移而来）：
 * 读写逻辑整体复用 SettingsService，仅换管理员守卫。
 */
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('settings')
  getSettings(): Promise<SiteSettingsDto> {
    return this.settings.getSettings();
  }

  @Patch('settings')
  updateSettings(
    @Body(new ZodValidationPipe(UpdateSiteSettingsInputSchema))
    input: UpdateSiteSettingsInput,
  ): Promise<SiteSettingsDto> {
    return this.settings.updateSettings(input);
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
