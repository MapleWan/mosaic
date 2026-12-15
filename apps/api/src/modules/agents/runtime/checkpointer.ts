import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { Pool } from 'pg';

/**
 * 会话记忆的存储。
 *
 * 刻意不用 `PostgresSaver.fromConnString()`：它内部自己 `new Pool()`，没法限制 `max`，
 * 而 checkpointer 的读写是每张图每一步都发生的，池子必须收口。这里给到 `max: 5` ——
 * 与 Prisma 主池叠加后仍在一个 CVM 上 PostgreSQL 默认 `max_connections=100` 的安全范围内
 * （见 docs/deploy.md）。
 *
 * 另一条红线：**这里绝不叫 `setup()`**。4 张 checkpoint 表连同 `checkpoint_migrations`
 * 的 v=0..5 版本行由 Prisma 迁移建好，运行期只读写；一旦误调 `setup()`，它会在请求路径上
 * 执行 DDL（并发下还会互相抢），把建表责任从迁移里偷走。
 */

/** 单进程内 checkpoint 读写用的池上限 */
const CHECKPOINT_POOL_DEFAULT = 5;
/** 上限再高也不超过这个数：这个池是和 Prisma 主池叠加在同一 PostgreSQL 上的 */
const CHECKPOINT_POOL_CEILING = 20;

/**
 * `Number('')` 是 0，而 pg 的 `max: 0` 要么不限连接、要么一个都拿不到 ——
 * 两种都比「回落默认」更难排，所以这里显式判范围而不是靠 `??`。
 * docker-compose 传空串（.env 里写了键但没赋值）正是这个形状。
 */
export function resolvePoolMax(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= CHECKPOINT_POOL_CEILING
    ? value
    : CHECKPOINT_POOL_DEFAULT;
}

@Injectable()
export class AgentCheckpointerService implements OnModuleDestroy {
  private readonly logger = new Logger(AgentCheckpointerService.name);
  private pool: Pool | null = null;
  private saver: PostgresSaver | null = null;

  constructor(private readonly config: ConfigService) {}

  /** 懒初始化：没开智能体开关的实例不该白白占一个连接池 */
  get(): PostgresSaver {
    if (this.saver) {
      return this.saver;
    }
    const connectionString = this.config.get<string>('DATABASE_URL');
    if (!connectionString) {
      throw new Error('DATABASE_URL 未配置，无法初始化智能体会话存储');
    }
    const poolMax = resolvePoolMax(process.env.AGENT_CHECKPOINT_POOL_MAX);
    this.pool = new Pool({ connectionString, max: poolMax });
    this.saver = new PostgresSaver(this.pool);
    this.logger.log(`智能体会话存储就绪（checkpoint 池 max=${poolMax}）`);
    return this.saver;
  }

  /**
   * 删掉一条会话的会话记忆。
   *
   * 会话没了，checkpoint 里的 thread 就没人引用了：它还占着库，
   * 而同一个 thread_id 再被用到时会把旧记忆读出来。清理失败只记日志 ——
   * 这是善后，不该让「删会话」这件事失败。
   */
  async deleteThread(threadId: string): Promise<void> {
    try {
      await this.get().deleteThread(threadId);
    } catch (error: unknown) {
      this.logger.warn(`会话记忆清理失败 thread=${threadId}: ${String(error)}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.pool) {
      return;
    }
    await this.pool.end().catch((error: unknown) => {
      this.logger.warn(`checkpoint 连接池关闭失败: ${String(error)}`);
    });
    this.pool = null;
    this.saver = null;
  }
}
