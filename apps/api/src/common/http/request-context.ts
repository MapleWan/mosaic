import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { Viewer } from '@maple/shared';

/** 已登录会话在请求上的内部上下文（不对外暴露） */
export interface RequestSessionContext {
  id: string;
  userId: string;
}

/** 已登录管理员在请求上的上下文（仅 /admin 通道，由 AdminAuthGuard 注入） */
export interface AdminRequestContext {
  id: string;
  username: string;
  sessionId: string;
}

/**
 * 全局 Viewer 中间件挂载后的请求对象。
 * 结构上是 express Request 的子集，便于在不引入 @types/express 的前提下复用。
 */
export interface ViewerRequest extends IncomingMessage {
  viewer?: Viewer;
  authSession?: RequestSessionContext;
  admin?: AdminRequestContext;
  /** PAT Bearer 认证成功后由 PatGuard 挂载的 token 主键（限流与审计维度） */
  patTokenId?: string;
  /** PAT Bearer 认证成功后由 PatGuard 挂载的 token 归属用户 id */
  patUserId?: string;
  /** express 依据 trust proxy 解析出的客户端 IP */
  ip?: string;
  /** express 解析出的协议（只有信任代理时才会采用 X-Forwarded-Proto） */
  protocol?: string;
  originalUrl?: string;
}

export interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'lax' | 'strict' | 'none';
  path?: string;
  maxAge?: number;
  expires?: Date;
  domain?: string;
}

/**
 * express Response 的 Cookie 子集。
 * 项目未安装 @types/express，这里用结构化类型声明，运行时仍是 express 的实现。
 */
export interface CookieResponse extends ServerResponse {
  cookie(name: string, value: string, options?: CookieOptions): unknown;
  clearCookie(name: string, options?: CookieOptions): unknown;
}

/** 极简 Cookie 解析：只处理 `name=value` 形式，值做一次 URL 解码 */
export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) {
    return cookies;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) {
      continue;
    }
    const name = part.slice(0, separator).trim();
    if (!name) {
      continue;
    }
    const rawValue = part.slice(separator + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }

  return cookies;
}

/** 读取单个请求头（同名多值取第一个） */
export function readHeader(
  headers: IncomingHttpHeaders,
  name: string,
): string | undefined {
  const value = headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

/** 取请求路径（去掉 query string） */
export function getPathname(req: ViewerRequest): string {
  const url = req.originalUrl ?? req.url ?? '/';
  const queryIndex = url.indexOf('?');
  return queryIndex < 0 ? url : url.slice(0, queryIndex);
}
