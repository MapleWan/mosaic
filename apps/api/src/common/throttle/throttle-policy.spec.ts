import { AGENT_LIMITS } from '@maple/shared';
import { describe, expect, it } from 'vitest';
import {
  AGENT_CHAT_THROTTLE,
  AGENT_CHAT_THROTTLE_LIMIT,
  DEFAULT_GLOBAL_THROTTLE_LIMIT,
  FALLBACK_THROTTLE_KEY,
  LOGIN_THROTTLE,
  LOGIN_THROTTLE_LIMIT,
  SHARE_UNLOCK_THROTTLE,
  SHARE_UNLOCK_THROTTLE_LIMIT,
  agentChatThrottleTracker,
  loginThrottleTracker,
  resolveGlobalThrottleLimit,
  shareUnlockThrottleTracker,
} from './throttle-policy.js';

describe('resolveGlobalThrottleLimit：THROTTLE_GLOBAL_LIMIT 解析', () => {
  it('未设置 / 空串 / 空白 → 默认 100', () => {
    expect(resolveGlobalThrottleLimit(undefined)).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
    expect(resolveGlobalThrottleLimit(null)).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
    expect(resolveGlobalThrottleLimit('')).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
    expect(resolveGlobalThrottleLimit('   ')).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
    expect(DEFAULT_GLOBAL_THROTTLE_LIMIT).toBe(100);
  });

  it('正整数 → 原值（允许受控调优，含首尾空白）', () => {
    expect(resolveGlobalThrottleLimit('1')).toBe(1);
    expect(resolveGlobalThrottleLimit('2')).toBe(2);
    expect(resolveGlobalThrottleLimit(' 250 ')).toBe(250);
  });

  it('0 / 负数 / 小数 / 科学计数 / 乱码 → 回落默认值（配置写错不等于关掉限流）', () => {
    expect(resolveGlobalThrottleLimit('0')).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
    expect(resolveGlobalThrottleLimit('-3')).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
    expect(resolveGlobalThrottleLimit('1.5')).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
    expect(resolveGlobalThrottleLimit('1e3')).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
    expect(resolveGlobalThrottleLimit('abc')).toBe(DEFAULT_GLOBAL_THROTTLE_LIMIT);
  });
});

describe('loginThrottleTracker：按 username 计数，与 IP 无关', () => {
  it('trim + lowercase 归一化（大小写与空白不产生新桶）', () => {
    expect(loginThrottleTracker({ body: { username: 'Maple' } })).toBe('username:maple');
    expect(loginThrottleTracker({ body: { username: '  MAPLE  ' } })).toBe('username:maple');
    expect(loginThrottleTracker({ body: { username: ' maple ' } })).toBe('username:maple');
  });

  it('不同 username → 不同桶（多账号互不挤占）', () => {
    expect(loginThrottleTracker({ body: { username: 'alice' } })).not.toBe(
      loginThrottleTracker({ body: { username: 'bob' } }),
    );
  });

  it('伪造 X-Forwarded-For / 不同 socket IP 不影响桶', () => {
    const base = { body: { username: 'maple' } };
    const forged = {
      ...base,
      ip: '203.0.113.7',
      socket: { remoteAddress: '203.0.113.7' },
      headers: { 'x-forwarded-for': '203.0.113.7' },
    };
    expect(loginThrottleTracker(forged)).toBe(loginThrottleTracker(base));
  });

  it('username 缺失 / 非字符串 / 空白 → 常量桶（不能靠“不传字段”逃逸）', () => {
    const expected = `username:${FALLBACK_THROTTLE_KEY}`;
    expect(loginThrottleTracker({})).toBe(expected);
    expect(loginThrottleTracker({ body: undefined })).toBe(expected);
    expect(loginThrottleTracker({ body: 'not-json' })).toBe(expected);
    expect(loginThrottleTracker({ body: { username: 42 } })).toBe(expected);
    expect(loginThrottleTracker({ body: { username: '' } })).toBe(expected);
    expect(loginThrottleTracker({ body: { username: '   ' } })).toBe(expected);
    expect(loginThrottleTracker(undefined)).toBe(expected);
    expect(loginThrottleTracker(null)).toBe(expected);
  });

  it('超长 username 被截断，避免把 12MB body 带进限流键', () => {
    const tracker = loginThrottleTracker({ body: { username: 'a'.repeat(5_000) } });
    expect(tracker.length).toBe('username:'.length + 200);
  });
});

describe('shareUnlockThrottleTracker：按 token 计数，与 IP 无关', () => {
  it('token 决定桶：同一 token 同桶，不同 token 不同桶', () => {
    expect(shareUnlockThrottleTracker({ params: { token: 'abc' } })).toBe('token:abc');
    expect(shareUnlockThrottleTracker({ params: { token: 'abc' }, ip: '1.1.1.1' })).toBe(
      'token:abc',
    );
    expect(shareUnlockThrottleTracker({ params: { token: 'abc' } })).not.toBe(
      shareUnlockThrottleTracker({ params: { token: 'def' } }),
    );
  });

  it('伪造 X-Forwarded-For 不影响桶', () => {
    const withXff = {
      params: { token: 'abc' },
      headers: { 'x-forwarded-for': '198.51.100.9' },
      ip: '198.51.100.9',
    };
    expect(shareUnlockThrottleTracker(withXff)).toBe('token:abc');
  });

  it('token 缺失 → 常量桶；超长 token 被截断', () => {
    expect(shareUnlockThrottleTracker({})).toBe(`token:${FALLBACK_THROTTLE_KEY}`);
    expect(shareUnlockThrottleTracker({ params: { token: '  ' } })).toBe(
      `token:${FALLBACK_THROTTLE_KEY}`,
    );
    expect(shareUnlockThrottleTracker({ params: { token: 't'.repeat(1_000) } }).length).toBe(
      'token:'.length + 200,
    );
  });
});

describe('agentChatThrottleTracker：按登录用户计数，与 IP 无关', () => {
  it('同一用户永远同桶，不同用户不同桶', () => {
    expect(agentChatThrottleTracker({ viewer: { user: { id: 'u1' } } })).toBe('user:u1');
    expect(agentChatThrottleTracker({ viewer: { user: { id: 'u2' } } })).toBe('user:u2');
  });

  it('伪造 X-Forwarded-For / 不同 socket IP 不影响桶', () => {
    const withSpoofedIp = { viewer: { user: { id: 'u1' } }, ip: '1.2.3.4' };
    expect(agentChatThrottleTracker(withSpoofedIp)).toBe('user:u1');
  });

  it('匿名 / 缺 viewer / 空 id → 常量桶（不能靠“不带身份”逃逸）', () => {
    expect(agentChatThrottleTracker({})).toBe(`user:${FALLBACK_THROTTLE_KEY}`);
    expect(agentChatThrottleTracker({ viewer: { authenticated: false } })).toBe(
      `user:${FALLBACK_THROTTLE_KEY}`,
    );
    expect(agentChatThrottleTracker({ viewer: { user: { id: '   ' } } })).toBe(
      `user:${FALLBACK_THROTTLE_KEY}`,
    );
  });
});

describe('路由级限流常量：限额与文档一致', () => {
  it('登录 5 / 60s，分享解锁 10 / 60s，且都带自定义 tracker', () => {
    expect(LOGIN_THROTTLE.default?.limit).toBe(5);
    expect(LOGIN_THROTTLE.default?.ttl).toBe(60_000);
    expect(LOGIN_THROTTLE_LIMIT).toBe(5);
    expect(LOGIN_THROTTLE.default?.getTracker).toBe(loginThrottleTracker);

    expect(SHARE_UNLOCK_THROTTLE.default?.limit).toBe(10);
    expect(SHARE_UNLOCK_THROTTLE.default?.ttl).toBe(60_000);
    expect(SHARE_UNLOCK_THROTTLE_LIMIT).toBe(10);
    expect(SHARE_UNLOCK_THROTTLE.default?.getTracker).toBe(shareUnlockThrottleTracker);

    // 智能体对话：10 / 60s / 用户，与共享契约的 AGENT_LIMITS.chatPerMinute 同一个口径
    expect(AGENT_CHAT_THROTTLE.default?.limit).toBe(10);
    expect(AGENT_CHAT_THROTTLE.default?.ttl).toBe(60_000);
    expect(AGENT_CHAT_THROTTLE_LIMIT).toBe(AGENT_LIMITS.chatPerMinute);
    expect(AGENT_CHAT_THROTTLE.default?.getTracker).toBe(agentChatThrottleTracker);
  });
});
