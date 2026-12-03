import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminChangePasswordInputSchema,
  AdminLoginInputSchema,
  type AdminChangePasswordInput,
  type AdminLoginInput,
  type AdminViewerDto,
} from '@maple/shared';
import { AdminAuthService } from './admin-auth.service.js';
import {
  ADMIN_SESSION_COOKIE,
  clearAdminSessionCookie,
  setAdminSessionCookie,
} from '../../common/admin-auth/admin-cookies.js';
import { AdminAuthGuard, CurrentAdmin } from '../../common/admin-auth/admin-auth.guard.js';
import { AdminSessionService } from '../../common/admin-auth/admin-session.service.js';
import { CSRF_COOKIE } from '../../common/auth/auth.constants.js';
import { setCsrfCookie } from '../../common/auth/auth-cookies.js';
import { generateCsrfToken } from '../../common/auth/session-token.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import {
  parseCookies,
  readHeader,
  type CookieResponse,
  type ViewerRequest,
} from '../../common/http/request-context.js';
import { LOGIN_THROTTLE } from '../../common/throttle/throttle-policy.js';

/**
 * 后台认证：独立 Cookie（maple_admin_session），CSRF 仍走全局 CsrfGuard
 * 的 maple_csrf 双提交（/admin/auth/csrf 负责下发，与主站 /auth/csrf 同机制）。
 */
@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    private readonly auth: AdminAuthService,
    private readonly sessions: AdminSessionService,
  ) {}

  /** 下发 / 复用 CSRF token；后台前端登录前先调本接口 */
  @Get('csrf')
  getCsrf(
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): { token: string } {
    return { token: this.ensureCsrf(req, res) };
  }

  /** 当前管理员；未登录返回 200 + { authenticated: false } */
  @Get('me')
  async me(
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<AdminViewerDto> {
    this.ensureCsrf(req, res);
    const cookies = parseCookies(readHeader(req.headers, 'cookie'));
    const session = cookies[ADMIN_SESSION_COOKIE]
      ? await this.sessions.resolve(cookies[ADMIN_SESSION_COOKIE])
      : null;
    if (!session) {
      return { authenticated: false };
    }
    return { authenticated: true, admin: session.admin };
  }

  /** 登录：与站点登录同用 LOGIN_THROTTLE（按 username 计数，5 次 / 分钟） */
  @Post('login')
  @HttpCode(200)
  @Throttle(LOGIN_THROTTLE)
  async login(
    @Body(new ZodValidationPipe(AdminLoginInputSchema)) input: AdminLoginInput,
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<AdminViewerDto> {
    const result = await this.auth.login(input, {
      userAgent: readHeader(req.headers, 'user-agent'),
      ip: req.ip ?? req.socket.remoteAddress,
    });
    setAdminSessionCookie(res, result.token);
    this.ensureCsrf(req, res);
    return { authenticated: true, admin: result.admin };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<{ ok: true }> {
    const cookies = parseCookies(readHeader(req.headers, 'cookie'));
    await this.auth.logout(cookies[ADMIN_SESSION_COOKIE]);
    clearAdminSessionCookie(res);
    return { ok: true };
  }

  @Patch('password')
  @UseGuards(AdminAuthGuard)
  async changePassword(
    @CurrentAdmin() admin: { id: string; sessionId: string },
    @Body(new ZodValidationPipe(AdminChangePasswordInputSchema))
    input: AdminChangePasswordInput,
  ): Promise<{ ok: true }> {
    await this.auth.changePassword(admin.id, admin.sessionId, input);
    return { ok: true };
  }

  /** 已有 CSRF Cookie 则复用，没有才生成并下发（与主站 ensureCsrf 同逻辑） */
  private ensureCsrf(req: ViewerRequest, res: CookieResponse): string {
    const cookies = parseCookies(readHeader(req.headers, 'cookie'));
    const existing = cookies[CSRF_COOKIE];
    if (existing) {
      return existing;
    }
    const token = generateCsrfToken();
    setCsrfCookie(res, token);
    return token;
  }
}
