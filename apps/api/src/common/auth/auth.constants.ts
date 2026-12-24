/** 会话 Cookie：HttpOnly，服务端只存 token 的 SHA-256 */
export const SESSION_COOKIE = 'maple_session';

/** CSRF 双提交 Cookie：必须可被前端 JS 读取，故非 HttpOnly */
export const CSRF_COOKIE = 'maple_csrf';

/** 变更请求必须携带的 CSRF 头 */
export const CSRF_HEADER = 'x-csrf-token';

/** 会话有效期 30 天，滑动续期 */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** 剩余有效期低于该阈值时才续期，避免每个请求都写库 */
export const SESSION_RENEW_THRESHOLD_MS = 25 * 24 * 60 * 60 * 1000;

/** CSRF Cookie 一年有效 */
export const CSRF_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

export const COOKIE_PATH = '/';

/**
 * CSRF 豁免路径（不含 /api 前缀写法也接受）：
 * - GET /auth/csrf 本身用于下发 token，不能先要求 token
 * - /health 供探活使用，无副作用
 *
 * PAT Bearer 端点不走 CSRF：CsrfGuard 对 `Authorization: Bearer msc_` 前缀直接放行
 * （CLI 与外部 harness 均走 PAT，不携带 Cookie，双提交无从谈起）。
 */
const CSRF_EXEMPT_PATHS = new Set(['/auth/csrf', '/health']);

function stripGlobalPrefix(pathname: string): string {
  if (pathname === '/api') {
    return '/';
  }
  return pathname.startsWith('/api/') ? pathname.slice('/api'.length) : pathname;
}

export function isCsrfExempt(pathname: string): boolean {
  return CSRF_EXEMPT_PATHS.has(stripGlobalPrefix(pathname));
}

/** 是否生产环境（决定 Cookie 是否加 Secure） */
export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/**
 * Cookie 是否加 Secure 标记。
 *
 * 默认跟随 NODE_ENV=production。但带 Secure 的 Cookie 只在 https（或 localhost）下
 * 才允许浏览器回传——公网 http 域名下浏览器会直接丢弃，登录态无法建立，
 * 表现为「密码正确但一直被弹回登录页」。
 * 因此允许用 COOKIE_SECURE 显式覆盖：
 *   'true'/'1'/'yes'/'on'  → 开启
 *   'false'/'0'/'no'/'off' → 关闭
 *   留空                   → 跟随 NODE_ENV
 */
export function isCookieSecure(): boolean {
  const raw = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on') {
    return true;
  }
  if (raw === 'false' || raw === '0' || raw === 'no' || raw === 'off') {
    return false;
  }
  return isProduction();
}
