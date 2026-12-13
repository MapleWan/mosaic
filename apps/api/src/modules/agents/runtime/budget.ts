import { AGENT_LIMITS } from '@maple/shared';

/**
 * run 级预算。
 *
 * 四重上限，任一触顶就停止继续喂模型：
 * 步数（防工具死循环）、单次 token（防长上下文滚雪球）、墙钟（防上游卡死把连接挂着不放）、
 * 每用户日 token（防一个人的失控脚本把整站额度烧光）。
 *
 * 默认值取共享契约里的 `AGENT_LIMITS`（前端展示同一口径），部署时可用 `AGENT_*` 环境变量覆盖；
 * 覆盖值非法（非正整数 / 低于硬下限）时忽略并回落到默认，宁可保守也不要配置写错就没预算。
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

/** 下限：允许调紧，但不允许调成「没有预算」 */
const FLOOR: AgentBudgetConfig = {
  maxSteps: 2,
  tokenBudget: 1_000,
  wallClockMs: 5_000,
  dailyTokenLimit: 1_000,
};

const OVERRIDES: ReadonlyArray<readonly [keyof AgentBudgetConfig, string]> = [
  ['maxSteps', 'AGENT_MAX_STEPS'],
  ['tokenBudget', 'AGENT_TOKEN_BUDGET'],
  ['wallClockMs', 'AGENT_WALL_CLOCK_MS'],
  ['dailyTokenLimit', 'AGENT_DAILY_TOKEN_LIMIT'],
];

export function resolveBudgetConfig(
  env: NodeJS.ProcessEnv = process.env,
): AgentBudgetConfig {
  const config: AgentBudgetConfig = {
    maxSteps: AGENT_LIMITS.maxSteps,
    tokenBudget: AGENT_LIMITS.tokenBudget,
    wallClockMs: AGENT_LIMITS.wallClockMs,
    dailyTokenLimit: AGENT_LIMITS.dailyTokenLimit,
  };
  for (const [key, name] of OVERRIDES) {
    const value = readPositiveInt(env[name]);
    if (value !== null && value >= FLOOR[key]) {
      config[key] = value;
    }
  }
  return config;
}

function readPositiveInt(raw: string | undefined): number | null {
  if (!raw) {
    return null;
  }
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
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
