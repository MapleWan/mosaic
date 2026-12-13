import { AGENT_LIMITS, AGENT_SETTING_BOUNDS } from '@maple/shared';

/**
 * AGENT_* 环境变量的解析（纯函数，无 Nest 依赖）。
 *
 * 定位是「引导默认值」：运行期真正生效的站点配置来自 site_settings 表
 * （管理后台维护），只有表里对应字段为 null（未自定义）时才回落到这里，
 * 再缺省才落到共享契约 `AGENT_LIMITS` 的展示默认。
 * AGENT_CHECKPOINT_POOL_MAX 不在这里 —— pg 连接池创建后不可热改，保持纯 env。
 *
 * tokenBudget / dailyTokenLimit 两项解析出的值语义是「站点默认」：
 * 既是用户未设置时的默认额度，也不再封顶用户可自定义的值（任意正整数）。
 * 低于硬下限 / 非整数一律忽略回落，与历史行为一致：宁可保守，也不要配置写错就没预算；
 * 上限只对 token 两项放开（MAX_SAFE_INTEGER），其余闸门仍受防呆区间约束。
 */

export type AgentEnvDefaults = {
  maxSteps: number;
  wallClockMs: number;
  userConcurrency: number;
  globalConcurrency: number;
  busyRetryAfterSeconds: number;
  tokenBudgetCap: number;
  dailyTokenLimitCap: number;
};

/** 撞闸时 Retry-After 的历史默认（不在 AGENT_LIMITS 里，语义只是提示值） */
const DEFAULT_BUSY_RETRY_AFTER_SECONDS = 5;

export function resolveAgentEnvDefaults(
  env: NodeJS.ProcessEnv = process.env,
): AgentEnvDefaults {
  return {
    maxSteps: readBounded(env.AGENT_MAX_STEPS, AGENT_SETTING_BOUNDS.maxSteps, AGENT_LIMITS.maxSteps),
    wallClockMs: readBounded(env.AGENT_WALL_CLOCK_MS, AGENT_SETTING_BOUNDS.wallClockMs, AGENT_LIMITS.wallClockMs),
    userConcurrency: readBounded(env.AGENT_USER_CONCURRENCY, AGENT_SETTING_BOUNDS.userConcurrency, AGENT_LIMITS.userConcurrency),
    globalConcurrency: readBounded(env.AGENT_GLOBAL_CONCURRENCY, AGENT_SETTING_BOUNDS.globalConcurrency, AGENT_LIMITS.globalConcurrency),
    busyRetryAfterSeconds: readBounded(
      env.AGENT_BUSY_RETRY_AFTER_SECONDS,
      AGENT_SETTING_BOUNDS.busyRetryAfterSeconds,
      DEFAULT_BUSY_RETRY_AFTER_SECONDS,
    ),
    tokenBudgetCap: readBounded(env.AGENT_TOKEN_BUDGET, AGENT_SETTING_BOUNDS.tokenBudget, AGENT_LIMITS.tokenBudget),
    dailyTokenLimitCap: readBounded(env.AGENT_DAILY_TOKEN_LIMIT, AGENT_SETTING_BOUNDS.dailyTokenLimit, AGENT_LIMITS.dailyTokenLimit),
  };
}

function readBounded(
  raw: string | undefined,
  bounds: { min: number; max: number },
  fallback: number,
): number {
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  return Number.isInteger(value) && value >= bounds.min && value <= bounds.max ? value : fallback;
}
