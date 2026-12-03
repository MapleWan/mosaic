import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { createParamDecorator } from '@nestjs/common';
import { ErrorCode } from '@maple/shared';
import { parseCookies, readHeader, type AdminRequestContext, type CookieResponse, type ViewerRequest } from '../http/request-context.js';
import { ADMIN_SESSION_COOKIE, setAdminSessionCookie } from './admin-cookies.js';
// 必须值导入（非 `import type`）：AdminAuthGuard 构造参数要靠 reflect-metadata 的
// design:paramtypes 在运行时拿到 AdminSessionService 这个类，才能被 Nest 容器解析注入。
import { AdminSessionService } from './admin-session.service.js';

/** 已登录管理员在请求上的上下文 */
export type AdminContext = AdminRequestContext;

/**
 * /admin/* 专用守卫：解析 maple_admin_session Cookie → admin_sessions。
 * 站点用户会话完全不能通过本守卫（两套表、两套 Cookie）。
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(private readonly sessions: AdminSessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ViewerRequest>();
    const res = context.switchToHttp().getResponse<CookieResponse>();

    const cookies = parseCookies(readHeader(req.headers, 'cookie'));
    const token = cookies[ADMIN_SESSION_COOKIE];
    if (!token) {
      throw this.unauthorized();
    }

    const session = await this.sessions.resolve(token);
    if (!session) {
      throw this.unauthorized();
    }

    // 滑动续期时同步重发 Cookie，与站点会话口径一致
    if (session.renewed) {
      setAdminSessionCookie(res, token);
    }

    req.admin = {
      id: session.admin.id,
      username: session.admin.username,
      sessionId: session.sessionId,
    };
    return true;
  }

  private unauthorized(): UnauthorizedException {
    return new UnauthorizedException({
      statusCode: 401,
      code: ErrorCode.UNAUTHORIZED,
      message: '请先登录管理后台',
    });
  }
}

/** 注入当前管理员；仅在 AdminAuthGuard 之后可用 */
export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AdminContext => {
    const req = ctx.switchToHttp().getRequest<ViewerRequest>();
    if (!req.admin) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '请先登录管理后台',
      });
    }
    return req.admin;
  },
);
