import { AGENT_LIMITS } from '@maple/shared';
import { describe, expect, it } from 'vitest';
import {
  AgentConcurrencyLimiter,
  resolveConcurrencyConfig,
  type ConcurrencyConfig,
} from './concurrency.js';

const CONFIG: ConcurrencyConfig = {
  userConcurrency: 2,
  globalConcurrency: 3,
  retryAfterSeconds: 7,
};

describe('resolveConcurrencyConfig', () => {
  it('默认值取自共享契约，retryAfter 兜到 5 秒', () => {
    expect(resolveConcurrencyConfig({})).toEqual({
      userConcurrency: AGENT_LIMITS.userConcurrency,
      globalConcurrency: AGENT_LIMITS.globalConcurrency,
      retryAfterSeconds: 5,
    });
  });

  it('非法环境变量回落默认，不会把闸门调成 0 导致谁都进不来', () => {
    const config = resolveConcurrencyConfig({
      AGENT_USER_CONCURRENCY: '0',
      AGENT_GLOBAL_CONCURRENCY: '-2',
      AGENT_BUSY_RETRY_AFTER_SECONDS: 'abc',
    });
    expect(config.userConcurrency).toBe(AGENT_LIMITS.userConcurrency);
    expect(config.globalConcurrency).toBe(AGENT_LIMITS.globalConcurrency);
    expect(config.retryAfterSeconds).toBe(5);
  });
});

describe('AgentConcurrencyLimiter', () => {
  it('同一用户的第 3 个并发被拒，原因是 user 且带 Retry-After', () => {
    const limiter = new AgentConcurrencyLimiter();
    const first = limiter.tryAcquire('u1', CONFIG);
    const second = limiter.tryAcquire('u1', CONFIG);
    expect([first.acquired, second.acquired]).toEqual([true, true]);
    const third = limiter.tryAcquire('u1', CONFIG);
    expect(third).toEqual({ acquired: false, reason: 'user', retryAfterSeconds: 7 });
  });

  it('不同用户互不影响，但共享全局闸门', () => {
    const limiter = new AgentConcurrencyLimiter();
    const leases = [
      limiter.tryAcquire('u1', CONFIG),
      limiter.tryAcquire('u2', CONFIG),
      limiter.tryAcquire('u3', CONFIG),
    ];
    expect(leases.every((l) => l.acquired)).toBe(true);
    expect(limiter.tryAcquire('u4', CONFIG)).toEqual({
      acquired: false,
      reason: 'global',
      retryAfterSeconds: 7,
    });
    expect(limiter.snapshot()).toEqual({ active: 3, users: 3 });
  });

  it('阈值按次传入：管理后台调紧后，下一个请求立刻生效，无需重建闸门', () => {
    const limiter = new AgentConcurrencyLimiter();
    expect(limiter.tryAcquire('u1', CONFIG).acquired).toBe(true);
    expect(limiter.tryAcquire('u1', CONFIG).acquired).toBe(true);
    // 同一个用户、同一份已占用计数，只换更紧的配置就该立刻拦下
    expect(limiter.tryAcquire('u1', { ...CONFIG, userConcurrency: 1 }).acquired).toBe(false);
  });

  it('release 之后闸门重新放行', () => {
    const limiter = new AgentConcurrencyLimiter();
    const lease = limiter.tryAcquire('u1', CONFIG);
    if (!lease.acquired) throw new Error('首次就该拿到');
    expect(limiter.tryAcquire('u1', CONFIG).acquired).toBe(true);
    expect(limiter.tryAcquire('u1', CONFIG).acquired).toBe(false);
    lease.lease.release();
    expect(limiter.tryAcquire('u1', CONFIG).acquired).toBe(true);
  });

  it('release 幂等：finally 与 catch 双路径重复调用不会把计数减穿', () => {
    const limiter = new AgentConcurrencyLimiter();
    const lease = limiter.tryAcquire('u1', CONFIG);
    if (!lease.acquired) throw new Error('首次就该拿到');
    lease.lease.release();
    lease.lease.release();
    lease.lease.release();
    expect(limiter.snapshot()).toEqual({ active: 0, users: 0 });
    // 被减穿的话，这里就该能一次拿到超过 userConcurrency 个
    expect(limiter.tryAcquire('u1', CONFIG).acquired).toBe(true);
    expect(limiter.tryAcquire('u1', CONFIG).acquired).toBe(true);
    expect(limiter.tryAcquire('u1', CONFIG).acquired).toBe(false);
  });

  it('用户额度释放后从 map 里摘掉，不留下永久占位', () => {
    const limiter = new AgentConcurrencyLimiter();
    const lease = limiter.tryAcquire('u1', CONFIG);
    expect(limiter.snapshot().users).toBe(1);
    if (lease.acquired) lease.lease.release();
    expect(limiter.snapshot().users).toBe(0);
  });
});
