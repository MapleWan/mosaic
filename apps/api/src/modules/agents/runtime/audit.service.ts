import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import {
  AGENT_LIMITS,
  type AgentAttachmentDto,
  type AgentRunStatus,
  type AgentRunUsage,
  type AgentStepKind,
  type StepResultPayload,
} from '@maple/shared';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { todayInZone } from '../../journal/day.util.js';
import { previewText } from './preview.js';

/**
 * run / step 的落库审计。
 *
 * 两条原则：
 * 1. 审计失败绝不能拖垮用户的请求——写库异常只记日志，run 继续跑完；
 *    （反过来，run 状态收尾失败会打 error 级日志，因为它意味着回放数据不完整。）
 * 2. 只落截断预览：`argsPreview` / `resultPreview` 走 `previewText`，
 *    永远不含 apiKey、baseUrl 凭据或完整文章正文。
 */

export type RunStepInput = {
  agentKey: string;
  kind: AgentStepKind;
  toolKey?: string | null;
  args?: unknown;
  result?: unknown;
  /** 结构化展示载荷（工具步）或正文段（模型步）：上游已过契约校验，这里只透传落库，回放与直播同源 */
  payload?: StepResultPayload | null;
  ok?: boolean;
  latencyMs?: number;
  tokensIn?: number;
  tokensOut?: number;
};

export type FinishRunInput = {
  status: AgentRunStatus;
  usage: AgentRunUsage;
  /** 助手正文：会话回放靠它，不必去拆 LangGraph 的 checkpoint JSON */
  answer?: string;
  errorCode?: string | null;
  errorMessage?: string | null;
};

export type DailyUsage = {
  date: string;
  tokensIn: number;
  tokensOut: number;
  runs: number;
  failedRuns: number;
};

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 开一条 run 并返回绑定它的记录器。
   * 记录器持有 run 内的步序号，所以它是一次性的，不能跨 run 复用。
   */
  async openRun(input: {
    userId: string;
    conversationId: string | null;
    message: string;
    /** 已落成图片库记录的提问配图；只存快照，data URL 不入库 */
    attachments?: AgentAttachmentDto[];
    /** 系统注入的简报（提案决策结果）：不存 inputPreview，回放时就不会多出用户气泡 */
    internal?: boolean;
  }): Promise<{ runId: string; recorder: RunAuditRecorder }> {
    const run = await this.prisma.agentRun.create({
      data: {
        userId: input.userId,
        conversationId: input.conversationId,
        status: 'running',
        // 存全文而不是 500 字预览：会话回放要把它当用户气泡用，截掉后半句会被当成 bug。
        // 长度已被入参校验（maxMessageLength）兜住，不会在这里失控。
        inputPreview: input.internal ? '' : previewText(input.message, AGENT_LIMITS.maxMessageLength),
        inputAttachments: input.attachments ?? [],
      },
      select: { id: true },
    });
    return { runId: run.id, recorder: new RunAuditRecorder(this.prisma, run.id, this.logger) };
  }

  /**
   * 当日 token 汇总，供日配额判定与 GET /agents/usage。
   * 口径与每日记录一致（Asia/Shanghai 日历日），`usage` 是 Json，只能在应用层累加。
   */
  async sumDailyUsage(userId: string, now: Date = new Date()): Promise<DailyUsage> {
    const date = todayInZone(now);
    const start = new Date(`${date}T00:00:00+08:00`);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const rows = await this.prisma.agentRun.findMany({
      where: { userId, startedAt: { gte: start, lt: end } },
      select: { status: true, usage: true },
    });

    let tokensIn = 0;
    let tokensOut = 0;
    let failedRuns = 0;
    for (const row of rows) {
      const usage = row.usage as Partial<AgentRunUsage> | null;
      tokensIn += Number(usage?.tokensIn ?? 0);
      tokensOut += Number(usage?.tokensOut ?? 0);
      if (row.status === 'failed') {
        failedRuns += 1;
      }
    }

    return { date, tokensIn, tokensOut, runs: rows.length, failedRuns };
  }
}

/** 一次 run 的审计写入通道 */
export class RunAuditRecorder {
  private index = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly runId: string,
    private readonly logger: Logger,
  ) {}

  /** 每个模型调用 / 工具调用 / 交接 / 提案都留一格，回放按 index 排序 */
  async step(input: RunStepInput): Promise<void> {
    const step = {
      runId: this.runId,
      index: this.index,
      agentKey: input.agentKey,
      kind: input.kind,
      toolKey: input.toolKey ?? null,
      argsPreview: input.args === undefined ? null : previewText(input.args),
      resultPreview: input.result === undefined ? null : previewText(input.result),
      resultPayload: (input.payload ?? null) as never,
      ok: input.ok ?? true,
      latencyMs: Math.max(0, Math.trunc(input.latencyMs ?? 0)),
      tokensIn: Math.max(0, Math.trunc(input.tokensIn ?? 0)),
      tokensOut: Math.max(0, Math.trunc(input.tokensOut ?? 0)),
    };
    this.index += 1;
    try {
      await this.prisma.agentStep.create({ data: step });
    } catch (error) {
      // 审计丢一格不值得让整个 run 失败
      this.logger.warn(`步骤落库失败 run=${this.runId} kind=${input.kind}: ${describe(error)}`);
    }
  }

  async finish(input: FinishRunInput): Promise<void> {
    try {
      await this.prisma.agentRun.update({
        where: { id: this.runId },
        data: {
          status: input.status,
          usage: { ...input.usage } as unknown as Prisma.InputJsonValue,
          answer: input.answer ?? '',
          errorCode: input.errorCode ?? null,
          errorMessage: input.errorMessage ? previewText(input.errorMessage, 500) : null,
          finishedAt: new Date(),
        },
      });
    } catch (error) {
      this.logger.error(`run 终态写入失败 run=${this.runId} status=${input.status}: ${describe(error)}`);
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
