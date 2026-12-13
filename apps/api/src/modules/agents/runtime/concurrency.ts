import { AGENT_LIMITS } from '@maple/shared';

/**
 * run 并发闸门（进程内信号量）。
 *
 * 不做排队：一次 run 最长要跑满墙钟预算（默认 60s），把请求塞进队列只会让用户对着
 * 转圈的输入框等待，不如立刻 429 + Retry-After 让他自己决定要不要再发。
 *
 * 单实例部署下进程内计数就够用；将来多副本要换成 Redis 信号量，只需替换这个类的实现，
 * 调用方（agent-runner）看到的接口不变。
 */

export type ConcurrencyConfig = {
  userConcurrency: number;
  globalConcurrency: number;
  /** 429 的 Retry-After 建议秒数 */
  retryAfterSeconds: number;
};

export type AgentLease = {
  release(): void;
};

export function resolveConcurrencyConfig(
  env: NodeJS.ProcessEnv = process.env,
): ConcurrencyConfig {
  return {
    userConcurrency: readPositive(env.AGENT_USER_CONCURRENCY, AGENT_LIMITS.userConcurrency),
    globalConcurrency: readPositive(env.AGENT_GLOBAL_CONCURRENCY, AGENT_LIMITS.globalConcurrency),
    retryAfterSeconds: readPositive(env.AGENT_BUSY_RETRY_AFTER_SECONDS, 5),
  };
}

function readPositive(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export type AcquireResult =
  | { acquired: true; lease: AgentLease }
  | { acquired: false; reason: 'user' | 'global'; retryAfterSeconds: number };

export class AgentConcurrencyLimiter {
  private readonly perUser = new Map<string, number>();
  private global = 0;

  constructor(private readonly config: ConcurrencyConfig = resolveConcurrencyConfig()) {}

  /** 瞬时判定，不等待：拿不到就返回原因，由调用方翻译成 429 */
  tryAcquire(userId: string): AcquireResult {
    const userCount = this.perUser.get(userId) ?? 0;
    if (userCount >= this.config.userConcurrency) {
      return { acquired: false, reason: 'user', retryAfterSeconds: this.config.retryAfterSeconds };
    }
    if (this.global >= this.config.globalConcurrency) {
      return { acquired: false, reason: 'global', retryAfterSeconds: this.config.retryAfterSeconds };
    }
    this.perUser.set(userId, userCount + 1);
    this.global += 1;

    let released = false;
    return {
      acquired: true,
      lease: {
        release: () => {
          // finally + catch 双路径都可能触发，必须幂等，否则计数会被减穿
          if (released) {
            return;
          }
          released = true;
          this.global = Math.max(0, this.global - 1);
          const next = (this.perUser.get(userId) ?? 1) - 1;
          if (next <= 0) {
            // 不删就会让每个发过一次消息的用户永久占一个 map 槽位
            this.perUser.delete(userId);
          } else {
            this.perUser.set(userId, next);
          }
        },
      },
    };
  }

  /** 只读观测，供健康检查 / 排障用 */
  snapshot(): { active: number; users: number } {
    return { active: this.global, users: this.perUser.size };
  }
}
