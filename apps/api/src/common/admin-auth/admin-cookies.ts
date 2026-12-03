import type { CookieOptions, CookieResponse } from '../http/request-context.js';
import {
  COOKIE_PATH,
  SESSION_RENEW_THRESHOLD_MS,
  SESSION_TTL_MS,
  isCookieSecure,
} from '../auth/auth.constants.js';

/** 管理员会话 Cookie：与站点会话同名机制、不同名称，两套登录态互不干扰 */
export const ADMIN_SESSION_COOKIE = 'maple_admin_session';

export { SESSION_TTL_MS, SESSION_RENEW_THRESHOLD_MS };

function baseOptions(): CookieOptions {
  return {
    path: COOKIE_PATH,
    sameSite: 'lax',
    secure: isCookieSecure(),
  };
}

export function setAdminSessionCookie(res: CookieResponse, token: string): void {
  res.cookie(ADMIN_SESSION_COOKIE, token, {
    ...baseOptions(),
    httpOnly: true,
    maxAge: SESSION_TTL_MS,
  });
}

export function clearAdminSessionCookie(res: CookieResponse): void {
  res.clearCookie(ADMIN_SESSION_COOKIE, { ...baseOptions(), httpOnly: true });
}
