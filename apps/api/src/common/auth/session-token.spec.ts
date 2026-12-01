import { describe, expect, it } from 'vitest';
import { isCsrfExempt } from './auth.constants.js';
import {
  constantTimeEqual,
  generateCsrfToken,
  generateSessionToken,
  hashSessionToken,
  isValidCsrfPair,
} from './session-token.js';

describe('session token', () => {
  it('32 字节随机数编码为 43 位 base64url', () => {
    const token = generateSessionToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('两次生成不重复', () => {
    expect(generateSessionToken()).not.toBe(generateSessionToken());
  });

  it('入库哈希为稳定的 64 位小写 hex，且与明文不同', () => {
    const token = 'example-token-value';
    const hash = hashSessionToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashSessionToken(token));
    expect(hash).not.toBe(token);
  });
});

describe('csrf token / 双提交校验', () => {
  it('csrf token 同样是 32 字节 base64url', () => {
    expect(generateCsrfToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('Cookie 与请求头一致才通过', () => {
    const token = generateCsrfToken();
    expect(isValidCsrfPair(token, token)).toBe(true);
  });

  it('缺失任意一侧或不一致都拒绝', () => {
    const token = generateCsrfToken();
    expect(isValidCsrfPair(undefined, token)).toBe(false);
    expect(isValidCsrfPair(token, undefined)).toBe(false);
    expect(isValidCsrfPair(token, generateCsrfToken())).toBe(false);
  });

  it('常量时间比较长度不同直接返回 false', () => {
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual('abcd', 'abcd')).toBe(true);
  });

  it('CSRF 豁免只覆盖 /auth/csrf 与 /health（含 /api 前缀）', () => {
    expect(isCsrfExempt('/api/auth/csrf')).toBe(true);
    expect(isCsrfExempt('/api/health')).toBe(true);
    expect(isCsrfExempt('/auth/csrf')).toBe(true);
    expect(isCsrfExempt('/api/auth/login')).toBe(false);
    expect(isCsrfExempt('/api/settings')).toBe(false);
  });
});
