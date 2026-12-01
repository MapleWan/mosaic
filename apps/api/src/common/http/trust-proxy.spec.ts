import { describe, expect, it } from 'vitest';
import { parseTrustProxy } from './trust-proxy.js';

describe('parseTrustProxy：未设置默认不信任任何代理头', () => {
  it('undefined / null / 空串 / 空白 → false', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy(null)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('   ')).toBe(false);
  });

  it('显式关闭值（大小写不敏感）→ false', () => {
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('FALSE')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
    expect(parseTrustProxy('off')).toBe(false);
    expect(parseTrustProxy('no')).toBe(false);
  });

  it('显式开启值 → true（仅限完全封闭的内网链路）', () => {
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('on')).toBe(true);
    expect(parseTrustProxy('yes')).toBe(true);
  });

  it('数字 → 信任最近 N 跳代理', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy(' 3 ')).toBe(3);
  });

  it('loopback / CIDR / 组合串原样交给 Express', () => {
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('10.0.0.0/8')).toBe('10.0.0.0/8');
    expect(parseTrustProxy('loopback, 172.16.0.0/12')).toBe('loopback, 172.16.0.0/12');
  });
});
