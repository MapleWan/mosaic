import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ChangePasswordInputSchema,
  ErrorCode,
  LoginInputSchema,
  type ChangePasswordInput,
  type LoginInput,
  type Viewer,
} from '@maple/shared';
import { AuthService } from './auth.service.js';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
} from '../../common/auth/auth.constants.js';
import {
  clearSessionCookie,
  setCsrfCookie,
  setSessionCookie,
} from '../../common/auth/auth-cookies.js';
import { generateCsrfToken } from '../../common/auth/session-token.js';
import { ANONYMOUS_VIEWER } from '../../common/auth/viewer.js';
import { SessionGuard } from '../../common/auth/session.guard.js';
import {
  CurrentSessionId,
  CurrentViewer,
} from '../../common/auth/current-viewer.decorator.js';
import {
  parseCookies,
  readHeader,
  type CookieResponse,
  type ViewerRequest,
} from '../../common/http/request-context.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { LOGIN_THROTTLE } from '../../common/throttle/throttle-policy.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** 下发 / 复用 CSRF token；前端随后把它放进 X-CSRF-Token 头 */
  @Get('csrf')
  getCsrf(
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): { token: string } {
    return { token: this.ensureCsrf(req, res) };
  }

  /** 当前访问者；匿名返回 200 + { authenticated: false } */
  @Get('me')
  getMe(
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Viewer {
    this.ensureCsrf(req, res);
    return req.viewer ?? ANONYMOUS_VIEWER;
  }

  /**
   * 登录：5 次 / 分钟 / username（trim + lowercase）。
   * 不按 IP 计数：Next rewrites 不追加真实 IP，X-Forwarded-For 完全由客户端控制，
   * 按 IP 分桶等于把限流键交给攻击者；缺失 username 时退化为单一常量桶。
   */
  @Post('login')
  @HttpCode(200)
  @Throttle(LOGIN_THROTTLE)
  async login(
    @Body(new ZodValidationPipe(LoginInputSchema)) input: LoginInput,
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<Viewer> {
    const result = await this.auth.login(input, {
      userAgent: readHeader(req.headers, 'user-agent'),
      ip: req.ip ?? req.socket.remoteAddress,
    });

    setSessionCookie(res, result.token);
    this.ensureCsrf(req, res);
    req.viewer = result.viewer;

    return result.viewer;
  }

  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<{ ok: true }> {
    const cookies = parseCookies(readHeader(req.headers, 'cookie'));
    await this.auth.logout(cookies[SESSION_COOKIE]);
    clearSessionCookie(res);
    return { ok: true };
  }

  @Patch('password')
  @UseGuards(SessionGuard)
  async changePassword(
    @CurrentViewer() viewer: Viewer,
    @CurrentSessionId() sessionId: string | undefined,
    @Body(new ZodValidationPipe(ChangePasswordInputSchema)) input: ChangePasswordInput,
  ): Promise<{ ok: true }> {
    if (!viewer.user) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '请先登录',
      });
    }

    await this.auth.changePassword(viewer.user.id, sessionId, input);
    return { ok: true };
  }

  /** 已有 CSRF Cookie 则复用，没有才生成并下发（与 /auth/me 共用） */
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
