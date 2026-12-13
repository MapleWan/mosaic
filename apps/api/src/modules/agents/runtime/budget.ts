import { AGENT_SETTING_BOUNDS } from '@maple/shared';
import { resolveAgentEnvDefaults } from '../../../common/config/agent-defaults.js';

/**
 * run 级预算。
 *
 * 四重上限，任一触顶就停止继续喂模型：
 * 步数（防工具死循环）、单次 token（防长上下文滚雪球）、墙钟（防上游卡死把连接挂着不放）、
 * 每用户日 token（防一个人的失控脚本整天空转上游）。
 *
 * 配置来源分三层（优先级从高到低）：
 * 1. 用户级 `users.agent_token_budget / agent_daily_token_limit`（BYO Key，费用自担，只收紧不放宽）；
 * 2. 站点级 `site_settings.agent_*`（管理后台维护，token 两项的语义是天花板 = 默认值 + 上限）；
 * 3. `AGENT_*` 环境变量引导值，最终兜底到共享契约的 `AGENT_LIMITS` 默认。
 */

export type AgentBudgetConfig = {
  maxSteps: number;
  tokenBudget: number;
  wallClockMs: number;
  dailyTokenLimit: number;
};

export type BudgetStopReason = 'steps' | 'tokens' | 'wallClock' | 'dailyTokens';

/** 写进 state 的部分必须是可 JSON 序列化的纯数据：checkpoint 会原样存下来 */
export type BudgetSnapshot = {
  steps: number;
  tokensIn: number;
  tokensOut: number;
  wallClockMs: number;
  /** 已用 token（输入 + 输出） */
  usedTokens: number;
  stopReason: BudgetStopReason | null;
};

/** 触顶时给用户看的说明：不写「预算」这种内部词，讲清楚为什么停在这里 */
export const BUDGET_STOP_MESSAGE: Record<BudgetStopReason, string> = {
  steps: '这次追问的步骤数用完了，我先把目前的结果给你。',
  tokens: '这轮对话已经接近模型的处理上限，我先停下来，你可以新开一个会话继续。',
  wallClock: '这一次跑得太久，为了不让连接一直挂着我先截断了。',
  dailyTokens: '你今天用到的模型额度已经用完，明天会重置。',
};

/** 下限：允许调紧，但不允许调成「没有预算」；与共享契约的输入边界同源 */
const FLOOR: AgentBudgetConfig = {
  maxSteps: AGENT_SETTING_BOUNDS.maxSteps.min,
  tokenBudget: AGENT_SETTING_BOUNDS.tokenBudget.min,
  wallClockMs: AGENT_SETTING_BOUNDS.wallClockMs.min,
  dailyTokenLimit: AGENT_SETTING_BOUNDS.dailyTokenLimit.min,
};

/** 站点级生效值：由 SettingsService 按 DB → env → AGENT_LIMITS 兜底链算出 */
export type AgentSiteLimits = {
  maxSteps: number;
  wallClockMs: number;
  userConcurrency: number;
  globalConcurrency: number;
  busyRetryAfterSeconds: number;
  tokenBudgetCap: number;
  dailyTokenLimitCap: number;
};

/** 用户自定义覆盖；null = 未设置，跟随站点默认（= 站点上限） */
export type UserBudgetOverrides = {
  tokenBudget: number | null;
  dailyTokenLimit: number | null;
};

/**
 * 合成某用户真正生效的 run 预算。
 *
 * tokenBudget / dailyTokenLimit 用 min(user ?? cap, cap) 而不是信任存储值：
 * 站点上限可能在用户保存后被调低，生效口径永远以当次读取的 cap 为准；
 * max 兜底 clamp 到 FLOOR，保证历史脏数据不会把预算变成「没有预算」。
 */
export function applyUserBudgetOverrides(
  site: AgentSiteLimits,
  user: UserBudgetOverrides,
): AgentBudgetConfig {
  return {
    maxSteps: site.maxSteps,
    wallClockMs: site.wallClockMs,
    tokenBudget: clamp(user.tokenBudget ?? site.tokenBudgetCap, FLOOR.tokenBudget, site.tokenBudgetCap),
    dailyTokenLimit: clamp(user.dailyTokenLimit ?? site.dailyTokenLimitCap, FLOOR.dailyTokenLimit, site.dailyTokenLimitCap),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 环境变量层的预算默认（站点配置未自定义时的回落）。
 * 运行期真正的生效值请走 SettingsService.getAgentRuntimeLimits() + applyUserBudgetOverrides。
 */
export function resolveBudgetConfig(
  env: NodeJS.ProcessEnv = process.env,
): AgentBudgetConfig {
  const defaults = resolveAgentEnvDefaults(env);
  return {
    maxSteps: defaults.maxSteps,
    tokenBudget: defaults.tokenBudgetCap,
    wallClockMs: defaults.wallClockMs,
    dailyTokenLimit: defaults.dailyTokenLimitCap,
  };
}

/**
 * 预算计数器。
 *
 * 真正的计数活在这个类里（不进 state，避免被 checkpoint 序列化成一堆数字后又丢失行为），
 * state 里只留 `snapshot()` 出来的纯数据供 finalize 节点与回放使用。
 */
export class RunBudget {
  private steps = 0;
  private tokensIn = 0;
  private tokensOut = 0;
  private stopReason: BudgetStopReason | null = null;
  private readonly startedAt = Date.now();

  constructor(
    private readonly limits: AgentBudgetConfig,
    /** 该用户当天已消耗的 token，来自 agent_runs 汇总 */
    private dailyUsedTokens = 0,
  ) {}

  get limitsSnapshot(): AgentBudgetConfig {
    return this.limits;
  }

  /** 每次模型调用前占一格；返回 false 表示已经不该再往下走了 */
  reserveStep(): boolean {
    this.steps += 1;
    return this.check() === null;
  }

  /** 模型回来后结算真实用量；上游没报 usage 时传 0，让墙钟与步数兜底 */
  addUsage(tokensIn: number, tokensOut: number): void {
    this.tokensIn += Math.max(0, Math.trunc(tokensIn));
    this.tokensOut += Math.max(0, Math.trunc(tokensOut));
    this.dailyUsedTokens += Math.max(0, Math.trunc(tokensIn)) + Math.max(0, Math.trunc(tokensOut));
  }

  /** 已知的日消耗起点（跨 run 累计，不含本 run） */
  get dailyUsedBeforeRun(): number {
    return this.dailyUsedTokens - this.tokensIn - this.tokensOut;
  }

  /** 触顶原因；没触顶返回 null */
  check(now: number = Date.now()): BudgetStopReason | null {
    if (this.stopReason) {
      return this.stopReason;
    }
    if (this.steps >= this.limits.maxSteps) {
      this.stopReason = 'steps';
    } else if (this.tokensIn + this.tokensOut >= this.limits.tokenBudget) {
      this.stopReason = 'tokens';
    } else if (now - this.startedAt >= this.limits.wallClockMs) {
      this.stopReason = 'wallClock';
    } else if (this.dailyUsedTokens >= this.limits.dailyTokenLimit) {
      this.stopReason = 'dailyTokens';
    }
    return this.stopReason;
  }

  /** 日配额是否在本 run 开始之前就已经用完：用于把 429 挡在真正开跑之前 */
  isDailyQuotaExhausted(): boolean {
    return this.dailyUsedBeforeRun >= this.limits.dailyTokenLimit;
  }

  snapshot(now: number = Date.now()): BudgetSnapshot {
    return {
      steps: this.steps,
      tokensIn: this.tokensIn,
      tokensOut: this.tokensOut,
      wallClockMs: now - this.startedAt,
      usedTokens: this.tokensIn + this.tokensOut,
      stopReason: this.check(now),
    };
  }
}
