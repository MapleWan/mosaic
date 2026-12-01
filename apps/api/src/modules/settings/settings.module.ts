import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SettingsService } from './settings.service.js';
import { SiteController } from './site.controller.js';

@Module({
  imports: [AuthModule],
  controllers: [SiteController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
