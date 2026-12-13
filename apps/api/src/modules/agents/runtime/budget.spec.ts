import { AGENT_LIMITS } from '@maple/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyUserBudgetOverrides,
  BUDGET_STOP_MESSAGE,
  RunBudget,
  resolveBudgetConfig,
  type AgentBudgetConfig,
  type AgentSiteLimits,
} from './budget.js';

const LIMITS: AgentBudgetConfig = {
  maxSteps: 4,
  tokenBudget: 1_000,
  wallClockMs: 10_000,
  dailyTokenLimit: 5_000,
};

afterEach(() => {
  vi.useRealTimers();
});

describe('resolveBudgetConfig', () => {
  it('没有环境变量时与前端展示的 AGENT_LIMITS 同一口径', () => {
    expect(resolveBudgetConfig({})).toEqual({
      maxSteps: AGENT_LIMITS.maxSteps,
      tokenBudget: AGENT_LIMITS.tokenBudget,
      wallClockMs: AGENT_LIMITS.wallClockMs,
      dailyTokenLimit: AGENT_LIMITS.dailyTokenLimit,
    });
  });

  it('接受合法的收紧值', () => {
    expect(
      resolveBudgetConfig({
        AGENT_MAX_STEPS: '6',
        AGENT_TOKEN_BUDGET: '40000',
        AGENT_WALL_CLOCK_MS: '90000',
        AGENT_DAILY_TOKEN_LIMIT: '300000',
      }),
    ).toEqual({ maxSteps: 6, tokenBudget: 40_000, wallClockMs: 90_000, dailyTokenLimit: 300_000 });
  });

  it('低于硬下限的配置被忽略，宁可保守也不要「没有预算」', () => {
    const config = resolveBudgetConfig({
      AGENT_MAX_STEPS: '1',
      AGENT_TOKEN_BUDGET: '10',
      AGENT_WALL_CLOCK_MS: '100',
      AGENT_DAILY_TOKEN_LIMIT: '0',
    });
    expect(config).toEqual({
      maxSteps: AGENT_LIMITS.maxSteps,
      tokenBudget: AGENT_LIMITS.tokenBudget,
      wallClockMs: AGENT_LIMITS.wallClockMs,
      dailyTokenLimit: AGENT_LIMITS.dailyTokenLimit,
    });
  });

  it('非整数 / 负数 / 空串一律回落', () => {
    for (const raw of ['abc', '2.5', '-3', '', ' ']) {
      expect(resolveBudgetConfig({ AGENT_MAX_STEPS: raw }).maxSteps).toBe(AGENT_LIMITS.maxSteps);
    }
  });

  it('token 两项不设上限：再大的 env 值也照收（站点默认，费用自担）', () => {
    expect(resolveBudgetConfig({ AGENT_TOKEN_BUDGET: '999999999' }).tokenBudget).toBe(
      999_999_999,
    );
    expect(resolveBudgetConfig({ AGENT_DAILY_TOKEN_LIMIT: '10000000000' }).dailyTokenLimit).toBe(
      10_000_000_000,
    );
  });

  it('非 token 闸门高于防呆上限的 env 仍被忽略：配置写错不会把闸门调飞', () => {
    expect(resolveBudgetConfig({ AGENT_MAX_STEPS: '999999999' }).maxSteps).toBe(
      AGENT_LIMITS.maxSteps,
    );
  });
});

describe('applyUserBudgetOverrides', () => {
  const SITE: AgentSiteLimits = {
    maxSteps: 12,
    wallClockMs: 60_000,
    userConcurrency: 2,
    globalConcurrency: 8,
    busyRetryAfterSeconds: 5,
    tokenBudgetCap: 32_000,
    dailyTokenLimitCap: 200_000,
  };

  it('用户未设置时跟随站点默认', () => {
    expect(applyUserBudgetOverrides(SITE, { tokenBudget: null, dailyTokenLimit: null })).toEqual({
      maxSteps: 12,
      wallClockMs: 60_000,
      tokenBudget: 32_000,
      dailyTokenLimit: 200_000,
    });
  });

  it('步数与墙钟始终用站点值（用户不可改）', () => {
    const merged = applyUserBudgetOverrides(SITE, {
      tokenBudget: 8_000,
      dailyTokenLimit: 50_000,
    });
    expect(merged.tokenBudget).toBe(8_000);
    expect(merged.dailyTokenLimit).toBe(50_000);
    expect(merged.maxSteps).toBe(SITE.maxSteps);
    expect(merged.wallClockMs).toBe(SITE.wallClockMs);
  });

  it('用户自定义值直接生效，不再受站点默认抦截（BYO Key、任意正整数）', () => {
    // 站点默认调低后，已保存的用户大值仍完整生效
    const larger = applyUserBudgetOverrides({ ...SITE, tokenBudgetCap: 16_000 }, {
      tokenBudget: 32_000,
      dailyTokenLimit: null,
    });
    expect(larger.tokenBudget).toBe(32_000);
    expect(larger.dailyTokenLimit).toBe(200_000);

    // 超过站点默认的天量值也不抦截
    const huge = applyUserBudgetOverrides(SITE, {
      tokenBudget: 5_000_000,
      dailyTokenLimit: 100_000_000,
    });
    expect(huge.tokenBudget).toBe(5_000_000);
    expect(huge.dailyTokenLimit).toBe(100_000_000);

    // 小于站点默认的收紧值也直接生效
    const tight = applyUserBudgetOverrides(SITE, { tokenBudget: 1, dailyTokenLimit: 1 });
    expect(tight.tokenBudget).toBe(1);
    expect(tight.dailyTokenLimit).toBe(1);
  });
});

describe('RunBudget', () => {
  it('步数触顶后 reserveStep 返回 false，原因是 steps', () => {
    const budget = new RunBudget({ ...LIMITS, wallClockMs: 10 ** 12 });
    expect([budget.reserveStep(), budget.reserveStep(), budget.reserveStep()]).toEqual([true, true, true]);
    expect(budget.reserveStep()).toBe(false);
    expect(budget.check()).toBe('steps');
  });

  it('token 触顶按输入 + 输出合计', () => {
    const budget = new RunBudget({ ...LIMITS, wallClockMs: 10 ** 12 });
    budget.reserveStep();
    budget.addUsage(600, 500);
    expect(budget.check()).toBe('tokens');
    expect(budget.snapshot().usedTokens).toBe(1_100);
  });

  it('墙钟触顶即使 token 很少也停', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T00:00:00.000Z'));
    const budget = new RunBudget(LIMITS);
    budget.reserveStep();
    expect(budget.check()).toBeNull();
    // 越过墙钟预算后，reserveStep 也不该再放行
    expect(budget.check(Date.now() + LIMITS.wallClockMs + 1)).toBe('wallClock');
    expect(budget.snapshot(Date.now() + LIMITS.wallClockMs + 1).wallClockMs).toBe(
      LIMITS.wallClockMs + 1,
    );
  });

  it('日配额是跨 run 累计的，且能在开跑之前就把人挡下', () => {
    const spent = new RunBudget(LIMITS, 5_000);
    expect(spent.isDailyQuotaExhausted()).toBe(true);
    expect(spent.check()).toBe('dailyTokens');

    const fresh = new RunBudget(LIMITS, 4_800);
    expect(fresh.isDailyQuotaExhausted()).toBe(false);
    fresh.reserveStep();
    fresh.addUsage(150, 100);
    expect(fresh.check()).toBe('dailyTokens');
    expect(fresh.dailyUsedBeforeRun).toBe(4_800);
  });

  it('首个触顶的原因会被记住，后续更严重的越界不改口', () => {
    const budget = new RunBudget({ ...LIMITS, maxSteps: 1, wallClockMs: 10 ** 12 });
    budget.reserveStep();
    expect(budget.check()).toBe('steps');
    budget.addUsage(99_999, 99_999);
    expect(budget.check()).toBe('steps');
  });

  it('负数与小数用量被截成非负整数，不会把计数带偏', () => {
    const budget = new RunBudget(LIMITS);
    budget.addUsage(-500, 10.9);
    expect(budget.snapshot().usedTokens).toBe(10);
  });

  it('snapshot 是纯数据，可以直接进 checkpoint', () => {
    const budget = new RunBudget({ ...LIMITS, wallClockMs: 10 ** 12 });
    budget.reserveStep();
    budget.addUsage(120, 30);
    const snapshot = budget.snapshot();
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it('四种停止原因都有面向用户的说法，不出现「预算」这类内部词', () => {
    expect(Object.keys(BUDGET_STOP_MESSAGE).sort()).toEqual(
      ['dailyTokens', 'steps', 'tokens', 'wallClock'],
    );
    for (const message of Object.values(BUDGET_STOP_MESSAGE)) {
      expect(message).not.toMatch(/budget|tokenBudget|wallClockMs/i);
      expect(message.length).toBeGreaterThan(8);
    }
  });
});
