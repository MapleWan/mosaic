import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode, PAT_PREFIX } from '@maple/shared';
import { CSRF_COOKIE, CSRF_HEADER, isCsrfExempt } from './auth.constants.js';
import { isValidCsrfPair } from './session-token.js';
import {
  getPathname,
  parseCookies,
  readHeader,
  type ViewerRequest,
} from '../http/request-context.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * 全局 CSRF 守卫（双提交 Cookie + Origin 校验）：
 * - GET/HEAD/OPTIONS 放行
 * - 其余请求必须 X-CSRF-Token 与 maple_csrf Cookie 完全一致
 * - 若带 Origin，则必须等于 SITE_URL 或与请求 Host 一致
 * - 仅豁免 /auth/csrf 与 /health；登录、登出、分享解锁同样受保护
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<ViewerRequest>();
    const method = (req.method ?? 'GET').toUpperCase();

    if (SAFE_METHODS.has(method) || isCsrfExempt(getPathname(req))) {
      return true;
    }

    // PAT Bearer 端点不走 CSRF：自定义 Authorization 头无法被浏览器 CSRF 攻击附带，
    // 带合法格式 PAT 前缀的请求必然非浏览器直发，双提交 Cookie 不适用。
    const authHeader = readHeader(req.headers, 'authorization');
    if (authHeader?.startsWith(`Bearer ${PAT_PREFIX}`)) {
      return true;
    }

    const cookies = parseCookies(readHeader(req.headers, 'cookie'));
    const cookieToken = cookies[CSRF_COOKIE];
    const headerToken = readHeader(req.headers, CSRF_HEADER);

    if (!isValidCsrfPair(cookieToken, headerToken)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: ErrorCode.FORBIDDEN,
        message: 'CSRF 校验失败，请刷新页面后重试',
      });
    }

    if (!this.isAllowedOrigin(readHeader(req.headers, 'origin'), req)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: ErrorCode.FORBIDDEN,
        message: '请求来源不受信任',
      });
    }

    return true;
  }

  private isAllowedOrigin(origin: string | undefined, req: ViewerRequest): boolean {
    if (!origin) {
      return true;
    }

    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      return false;
    }

    const configuredSiteUrl =
      this.config.get<string>('SITE_URL') ?? this.config.get<string>('NEXT_PUBLIC_SITE_URL');
    if (configuredSiteUrl) {
      try {
        if (new URL(configuredSiteUrl).origin === parsedOrigin.origin) {
          return true;
        }
      } catch {
        // SITE_URL 配错时退回 Host 比较
      }
    }

    const host = readHeader(req.headers, 'host');
    if (!host) {
      return false;
    }
    if (host === parsedOrigin.host) {
      return true;
    }

    // 协议只信 express 的 req.protocol：它在 trust proxy 未启用时忽略
    // X-Forwarded-Proto，避免攻击者伪造该头把任意 Origin 拼成“同源”。
    const protocol = req.protocol ?? 'http';
    return `${protocol}://${host}` === parsedOrigin.origin;
  }
}
