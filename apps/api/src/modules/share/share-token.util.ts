import { createHash, createHmac, randomBytes } from 'node:crypto';
import { isCookieSecure } from '../../common/auth/auth.constants.js';
import { constantTimeEqual } from '../../common/auth/session-token.js';
import type { CookieOptions } from '../../common/http/request-context.js';

/**
 * 分享解锁 Cookie 名前缀。
 *
 * 每个分享链接用独立 Cookie（名字带 shareId 摘要）：
 * 同一浏览器同时解锁多个分享时互不覆盖，避免 A 链接的 Cookie 把 B 链接踢掉。
 */
export const SHARE_COOKIE_PREFIX = 'maple_share_';

/** 由 shareId 派生稳定的 Cookie 名（不直接暴露内部 id） */
export function shareCookieName(shareId: string): string {
  const digest = createHash('sha256').update(shareId).digest('hex').slice(0, 16);
  return `${SHARE_COOKIE_PREFIX}${digest}`;
}

/** 分享会话有效期：2 小时（与计划一致，不随文章分享链接有效期滑动） */
export const SHARE_COOKIE_TTL_SECONDS = 2 * 60 * 60;
export const SHARE_COOKIE_TTL_MS = SHARE_COOKIE_TTL_SECONDS * 1000;

export interface ShareCookiePayload {
  shareId: string;
  expiresAtSeconds: number;
}

/**
 * 分享 token：32 字节随机数 → base64url。
 * 256 位熵，URL 安全，不可猜测；与 session token 同源策略但不复用（用途隔离）。
 */
export function generateShareToken(): string {
  return randomBytes(32).toString('base64url');
}

/** 分享链接是否已过期（null = 永不过期） */
export function isShareExpired(
  expiresAt: Date | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  return expiresAt !== null && expiresAt !== undefined && expiresAt.getTime() <= nowMs;
}

/** HMAC-SHA256(`${shareId}.${expSeconds}`)，输出 base64url */
function signSharePayload(shareId: string, expiresAtSeconds: number, secret: string): string {
  return createHmac('sha256', secret)
    .update(`${shareId}.${expiresAtSeconds}`)
    .digest('base64url');
}

/**
 * 生成 Cookie 值：`${shareId}.${expSeconds}.${hmac}`。
 * 只对匹配的分享链接生效：校验时除了签名还要比对 shareId。
 */
export function createShareCookieValue(
  shareId: string,
  secret: string,
  nowMs: number = Date.now(),
): string {
  const expiresAtSeconds = Math.floor(nowMs / 1000) + SHARE_COOKIE_TTL_SECONDS;
  const mac = signSharePayload(shareId, expiresAtSeconds, secret);
  return `${shareId}.${expiresAtSeconds}.${mac}`;
}

/**
 * 校验 Cookie：格式 → 常量时间比较签名 → 是否过期。
 * 任何一项不通过都返回 null（视为未解锁），绝不抛异常暴露细节。
 */
export function verifyShareCookieValue(
  value: string | undefined,
  secret: string,
  nowMs: number = Date.now(),
): ShareCookiePayload | null {
  if (!value) {
    return null;
  }

  const parts = value.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [shareId, expiresRaw, mac] = parts;
  if (!shareId || !expiresRaw || !mac) {
    return null;
  }
  if (!/^\d+$/.test(expiresRaw)) {
    return null;
  }

  const expiresAtSeconds = Number(expiresRaw);
  const expected = signSharePayload(shareId, expiresAtSeconds, secret);
  if (!constantTimeEqual(mac, expected)) {
    return null;
  }
  if (expiresAtSeconds * 1000 <= nowMs) {
    return null;
  }

  return { shareId, expiresAtSeconds };
}

/** 分享 Cookie 属性：HttpOnly + SameSite=Lax + Path=/，Secure 由 COOKIE_SECURE 决定 */
export function shareCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isCookieSecure(),
    maxAge: SHARE_COOKIE_TTL_MS,
  };
}
