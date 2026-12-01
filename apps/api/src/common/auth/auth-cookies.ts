import type { CookieOptions, CookieResponse } from '../http/request-context.js';
import {
  COOKIE_PATH,
  CSRF_COOKIE,
  CSRF_COOKIE_MAX_AGE_MS,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  isCookieSecure,
} from './auth.constants.js';

function baseOptions(): CookieOptions {
  return {
    path: COOKIE_PATH,
    sameSite: 'lax',
    secure: isCookieSecure(),
  };
}

/** 会话 Cookie：HttpOnly，30 天有效（滑动续期由 SessionService 更新） */
export function setSessionCookie(res: CookieResponse, token: string): void {
  res.cookie(SESSION_COOKIE, token, {
    ...baseOptions(),
    httpOnly: true,
    maxAge: SESSION_TTL_MS,
  });
}

export function clearSessionCookie(res: CookieResponse): void {
  res.clearCookie(SESSION_COOKIE, { ...baseOptions(), httpOnly: true });
}

/** CSRF Cookie：非 HttpOnly，前端读取后放进 X-CSRF-Token 头 */
export function setCsrfCookie(res: CookieResponse, token: string): void {
  res.cookie(CSRF_COOKIE, token, {
    ...baseOptions(),
    httpOnly: false,
    maxAge: CSRF_COOKIE_MAX_AGE_MS,
  });
}

export function clearCsrfCookie(res: CookieResponse): void {
  res.clearCookie(CSRF_COOKIE, { ...baseOptions(), httpOnly: false });
}
