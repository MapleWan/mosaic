import { resolveAgentEnvDefaults } from '../../../common/config/agent-defaults.js';

/**
 * run 并发闸门（进程内信号量）。
 *
 * 不做排队：一次 run 最长要跑满墙钟预算（默认 60s），把请求塞进队列只会让用户对着
 * 转圈的输入框等待，不如立刻 429 + Retry-After 让他自己决定要不要再发。
 *
 * 单实例部署下进程内计数就够用；将来多副本要换成 Redis 信号量，只需替换这个类的实现，
 * 调用方（agent-runner）看到的接口不变。
 *
 * 闸门阈值不固定在构造期：配置已入库（管理后台可改），每次 tryAcquire 由调用方
 * 传入当前生效值，改完下一个请求就生效，不需要重启。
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

/** 环境变量层的并发默认（站点配置未自定义时的回落） */
export function resolveConcurrencyConfig(
  env: NodeJS.ProcessEnv = process.env,
): ConcurrencyConfig {
  const defaults = resolveAgentEnvDefaults(env);
  return {
    userConcurrency: defaults.userConcurrency,
    globalConcurrency: defaults.globalConcurrency,
    retryAfterSeconds: defaults.busyRetryAfterSeconds,
  };
}

export type AcquireResult =
  | { acquired: true; lease: AgentLease }
  | { acquired: false; reason: 'user' | 'global'; retryAfterSeconds: number };

export class AgentConcurrencyLimiter {
  private readonly perUser = new Map<string, number>();
  private global = 0;

  /** 瞬时判定，不等待：拿不到就返回原因，由调用方翻译成 429 */
  tryAcquire(userId: string, config: ConcurrencyConfig): AcquireResult {
    const userCount = this.perUser.get(userId) ?? 0;
    if (userCount >= config.userConcurrency) {
      return { acquired: false, reason: 'user', retryAfterSeconds: config.retryAfterSeconds };
    }
    if (this.global >= config.globalConcurrency) {
      return { acquired: false, reason: 'global', retryAfterSeconds: config.retryAfterSeconds };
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
