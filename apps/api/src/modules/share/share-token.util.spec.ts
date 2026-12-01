import { describe, expect, it } from 'vitest';
import {
  SHARE_COOKIE_TTL_MS,
  SHARE_COOKIE_TTL_SECONDS,
  createShareCookieValue,
  generateShareToken,
  isShareExpired,
  verifyShareCookieValue,
} from './share-token.util.js';

const SECRET = 'test-share-secret';
const OTHER_SECRET = 'another-secret';

describe('generateShareToken', () => {
  it('生成 base64url 字符集（URL 安全）', () => {
    const token = generateShareToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('32 字节随机数编码后长度固定为 43', () => {
    expect(generateShareToken()).toHaveLength(43);
  });

  it('1000 次生成无重复', () => {
    const tokens = new Set<string>();
    for (let index = 0; index < 1000; index += 1) {
      tokens.add(generateShareToken());
    }
    expect(tokens.size).toBe(1000);
  });
});

describe('isShareExpired', () => {
  const now = Date.UTC(2026, 0, 1, 0, 0, 0);

  it('null / undefined 永不过期', () => {
    expect(isShareExpired(null, now)).toBe(false);
    expect(isShareExpired(undefined, now)).toBe(false);
  });

  it('过去时间视为过期', () => {
    expect(isShareExpired(new Date(now - 1), now)).toBe(true);
  });

  it('未来时间未过期', () => {
    expect(isShareExpired(new Date(now + 1), now)).toBe(false);
  });

  it('恰好等于当前时刻视为过期（边界闭合）', () => {
    expect(isShareExpired(new Date(now), now)).toBe(true);
  });
});

describe('分享 Cookie 签名', () => {
  it('签发的 Cookie 能通过校验并还原 shareId', () => {
    const value = createShareCookieValue('share-1', SECRET);
    const payload = verifyShareCookieValue(value, SECRET);
    expect(payload?.shareId).toBe('share-1');
  });

  it('Cookie 有效期与常量一致（2 小时）', () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    const value = createShareCookieValue('share-1', SECRET, now);
    const expiresAtSeconds = Number(value.split('.')[1]);
    expect(expiresAtSeconds * 1000 - now).toBe(SHARE_COOKIE_TTL_MS);
    expect(SHARE_COOKIE_TTL_MS).toBe(SHARE_COOKIE_TTL_SECONDS * 1000);
  });

  it('篡改 shareId 后校验失败（防止 Cookie 跨分享复用）', () => {
    const value = createShareCookieValue('share-1', SECRET);
    const [, exp, mac] = value.split('.');
    expect(verifyShareCookieValue(`share-2.${exp}.${mac}`, SECRET)).toBeNull();
  });

  it('篡改过期时间后校验失败', () => {
    const value = createShareCookieValue('share-1', SECRET);
    const [shareId, , mac] = value.split('.');
    const forgedExp = String(Math.floor(Date.now() / 1000) + 999_999);
    expect(verifyShareCookieValue(`${shareId}.${forgedExp}.${mac}`, SECRET)).toBeNull();
  });

  it('换密钥后校验失败', () => {
    const value = createShareCookieValue('share-1', SECRET);
    expect(verifyShareCookieValue(value, OTHER_SECRET)).toBeNull();
  });

  it('已过期的 Cookie 校验失败', () => {
    const twoHoursAgo = Date.now() - SHARE_COOKIE_TTL_MS - 1000;
    const value = createShareCookieValue('share-1', SECRET, twoHoursAgo);
    expect(verifyShareCookieValue(value, SECRET)).toBeNull();
  });

  it('格式异常一律返回 null', () => {
    expect(verifyShareCookieValue(undefined, SECRET)).toBeNull();
    expect(verifyShareCookieValue('', SECRET)).toBeNull();
    expect(verifyShareCookieValue('only-one-part', SECRET)).toBeNull();
    expect(verifyShareCookieValue('a.b', SECRET)).toBeNull();
    expect(verifyShareCookieValue('share-1.not-a-number.mac', SECRET)).toBeNull();
  });
});
