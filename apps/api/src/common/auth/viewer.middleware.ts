import { Injectable, type NestMiddleware } from '@nestjs/common';
import { SESSION_COOKIE } from './auth.constants.js';
import { clearSessionCookie, setSessionCookie } from './auth-cookies.js';
import { SessionService } from './session.service.js';
import { ANONYMOUS_VIEWER, authenticatedViewer } from './viewer.js';
import {
  parseCookies,
  readHeader,
  type CookieResponse,
  type ViewerRequest,
} from '../http/request-context.js';

type Next = (error?: unknown) => void;

/**
 * 全局 Viewer 中间件：
 * 解析 maple_session Cookie → 会话表（token 取 SHA-256）→ 校验有效期，
 * 把 { authenticated, user, canEdit } 挂到 req.viewer，供控制器与可见性服务复用。
 * 无效 / 过期 Cookie 会立即清理，避免浏览器一直带着死 token。
 */
@Injectable()
export class ViewerMiddleware implements NestMiddleware {
  constructor(private readonly sessions: SessionService) {}

  async use(req: ViewerRequest, res: CookieResponse, next: Next): Promise<void> {
    req.viewer = ANONYMOUS_VIEWER;

    const cookies = parseCookies(readHeader(req.headers, 'cookie'));
    const token = cookies[SESSION_COOKIE];
    if (!token) {
      next();
      return;
    }

    try {
      const session = await this.sessions.resolve(token);
      if (!session) {
        clearSessionCookie(res);
        next();
        return;
      }

      // 滑动续期时库内 expiresAt 已延长，浏览器 Cookie 也要同步重发，
      // 否则 30 天后 Cookie 先过期，库里的有效会话永远用不上。
      if (session.renewed) {
        setSessionCookie(res, token);
      }

      req.viewer = authenticatedViewer(session.user);
      req.authSession = { id: session.sessionId, userId: session.userId };
    } catch (error) {
      next(error);
      return;
    }

    next();
  }
}
