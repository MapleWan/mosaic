import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { SessionService } from '../../common/auth/session.service.js';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { ViewerMiddleware } from '../../common/auth/viewer.middleware.js';

@Module({
  controllers: [AuthController],
  providers: [AuthService, SessionService, SessionGuard, ViewerMiddleware],
  exports: [SessionService, SessionGuard, ViewerMiddleware],
})
export class AuthModule {}
