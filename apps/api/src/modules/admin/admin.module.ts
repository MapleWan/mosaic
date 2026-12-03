import { Module } from '@nestjs/common';
import { AdminAuthGuard } from '../../common/admin-auth/admin-auth.guard.js';
import { AdminSessionService } from '../../common/admin-auth/admin-session.service.js';
import { ImagesModule } from '../images/images.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { AdminAuthController } from './admin-auth.controller.js';
import { AdminAuthService } from './admin-auth.service.js';
import { AdminContentController } from './admin-content.controller.js';
import { AdminContentService } from './admin-content.service.js';
import { AdminInvitationsController } from './admin-invitations.controller.js';
import { AdminSettingsController } from './admin-settings.controller.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminService } from './admin.service.js';

/**
 * 管理后台 API（/admin/*）：独立认证基建 + 全量内容管理。
 * AdminSessionService / AdminAuthGuard 只在本模块内提供，
 * 站点侧的 SessionGuard / Viewer 中间件与之完全无交集。
 */
@Module({
  imports: [ImagesModule, SettingsModule],
  controllers: [
    AdminAuthController,
    AdminUsersController,
    AdminInvitationsController,
    AdminSettingsController,
    AdminContentController,
  ],
  providers: [
    AdminAuthService,
    AdminService,
    AdminContentService,
    AdminSessionService,
    AdminAuthGuard,
  ],
})
export class AdminModule {}
