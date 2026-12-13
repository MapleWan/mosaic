import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AGENT_LIMITS,
  ErrorCode,
  ProposalInteractionSchema,
  type AgentProposalDto,
  type AgentProposalResolution,
  type AgentProposalStatus,
  type ProposalInteraction,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { AgentContextFactory, requireUserId } from './agent-context.js';
import { findAgentTool } from '../tools/registry.js';
import { previewText } from './preview.js';
import type { ProposalRecorder } from '../graph/deps.js';

/**
 * Proposal 的执行通道：候选写操作 → 待确认 → 用户批准后才真正落库。
 *
 * 一期没有任何写工具，这个类里的**记录 / 列出 / 拒绝**是会被真实 exercised 的骨架，
 * **执行**分支则要等第一个 `confirm: 'proposal'` 的工具接进来。之所以现在就写全：
 * 「先提案、后执行」这条链的安全性恰恰在 approve 那一步（复验入参 + 换用确认时刻的身份），
 * 留到接工具时再补，最容易漏的就是这两点。
 *
 * 三条不变量：
 * 1. 只为注册表里存在、且声明 `confirm: 'proposal'` 的工具落提案；
 * 2. approve 时用工具**自己的 zod schema 重新解析库里的 args**，不信任历史形状（工具定义会演进）；
 * 3. 执行用的 ctx 来自点「确认」那一刻的 viewer，而不是产生提案的那个 run。
 */
@Injectable()
export class ProposalExecutor {
  private readonly logger = new Logger(ProposalExecutor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contexts: AgentContextFactory,
  ) {}

  /**
   * 绑上本次 run 的身份，返回编排图能直接用的记录器。
   *
   * 提案归属不让图节点传 userId：身份只能从 ctx 流过来，走参数递迭代就会多一个「模型能影响它」的想象空间。
   */
  boundFor(params: { userId: string; runId: string | null }): ProposalRecorder {
    return {
      record: (input) =>
        this.recordFor(input, params),
    };
  }

  private async recordFor(
    input: {
      agentKey: string;
      toolKey: string;
      args: unknown;
      summary: string;
      interaction?: ProposalInteraction | null;
      idempotencyKey: string;
    },
    owner: { userId: string; runId: string | null },
  ): Promise<{ id: string; expiresAt: Date | null } | null> {
    const tool = findAgentTool(input.toolKey);
    if (!tool) {
      this.logger.warn(`未注册的工具产生了提案，已丢弃：${input.toolKey}`);
      return null;
    }
    if (tool.confirm !== 'proposal') {
      // 无需确认的只读工具本就该直接执行，走到这里说明工具定义或装配错了
      this.logger.warn(`工具 ${input.toolKey} 不需要确认，忽略其提案`);
      return null;
    }
    const row = await this.prisma.agentProposal.upsert({
      where: {
        userId_idempotencyKey: { userId: owner.userId, idempotencyKey: input.idempotencyKey },
      },
      create: {
        userId: owner.userId,
        runId: owner.runId,
        agentKey: input.agentKey,
        toolKey: tool.key,
        args: input.args as never,
        summary: input.summary,
        interaction: (input.interaction ?? null) as never,
        status: 'pending',
        idempotencyKey: input.idempotencyKey,
        expiresAt: new Date(Date.now() + AGENT_LIMITS.proposalTtlMs),
      },
      // 命中幂等键就复用已有那条，不产生第二个待确认
      update: {},
      select: { id: true, expiresAt: true },
    });
    return { id: row.id, expiresAt: row.expiresAt };
  }

  async listPending(viewer: Viewer): Promise<AgentProposalDto[]> {
    const rows = await this.prisma.agentProposal.findMany({
      where: { userId: requireUserId(viewer), status: 'pending', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: PROPOSAL_INCLUDE,
    });
    return rows.map(toProposalDto);
  }

  async countPending(viewer: Viewer): Promise<number> {
    return this.prisma.agentProposal.count({
      where: { userId: requireUserId(viewer), status: 'pending', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    });
  }

  async reject(viewer: Viewer, proposalId: string, note?: string): Promise<AgentProposalDto> {
    const row = await this.mustOwn(viewer, proposalId);
    // 重复提交同一决定：把最终状态原样返回，前端才能把「提交中」收尾成确定结果
    if (row.status === 'rejected') {
      return toProposalDto(row);
    }
    if (row.status !== 'pending') {
      throw new ConflictException(
        errorBody(409, ErrorCode.CONFLICT, `提案已经是 ${row.status} 状态，不能再次处理`),
      );
    }
    const updated = await this.prisma.agentProposal.update({
      where: { id: row.id },
      data: { status: 'rejected', errorMessage: note ? previewText(note, 500) : null },
      include: PROPOSAL_INCLUDE,
    });
    return toProposalDto(updated);
  }

  /**
   * 批准并立即执行。
   *
   * 状态流转用 `updateMany` 做乐观锁：两个人同时点确认时只有第一个能把 pending 改成 approved，
   * 第二个会命中 0 行 —— 于是「同一动作被执行两次」在库层面就被挡住，而不是靠前端禁用按钮。
   *
   * resolution（用户在卡片上的选择 / 输入）在抢占状态**之前**合并：合并失败直接 400，
   * 提案还是 pending，用户可以改了重提，而不是留下一条「已批准但执行失败」的残局。
   */
  async approve(
    viewer: Viewer,
    proposalId: string,
    resolution?: AgentProposalResolution,
  ): Promise<AgentProposalDto> {
    const row = await this.mustOwn(viewer, proposalId);
    // 已经执行过（applied / failed）说明这是一次重复提交：
    // 执行只发生一次是必然的（下一次 updateMany 会抢不到），但直接把最终结果原样返回，
    // 用户可以拿到「到底写没写进去」，而不是一句「已经是 applied 状态」的报错。
    if (row.status === 'applied' || row.status === 'failed') {
      return toProposalDto(row);
    }
    if (row.status !== 'pending') {
      throw new ConflictException(
        errorBody(409, ErrorCode.CONFLICT, `提案已经是 ${row.status} 状态，不能再次处理`),
      );
    }
    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
      await this.prisma.agentProposal.update({ where: { id: row.id }, data: { status: 'expired' } });
      throw new ConflictException(errorBody(409, ErrorCode.CONFLICT, '提案已过期，请重新发起'));
    }

    // 先把交互结果合并进入参，再抢占状态：坏 resolution 不该把提案推进到 approved
    const mergedArgs = mergeResolution(row.args, row.interaction, resolution);

    const claimed = await this.prisma.agentProposal.updateMany({
      where: { id: row.id, status: 'pending' },
      data: { status: 'approved' },
    });
    if (claimed.count === 0) {
      throw new ConflictException(errorBody(409, ErrorCode.CONFLICT, '提案已被处理'));
    }

    try {
      const applied = await this.apply(viewer, row.toolKey, mergedArgs, row.agentKey, row.runId);
      return toProposalDto(
        await this.prisma.agentProposal.update({
          where: { id: row.id },
          data: { status: 'applied', appliedResult: applied as never, errorMessage: null },
          include: PROPOSAL_INCLUDE,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 失败原因面向用户可读；内部堆栈只进日志
      this.logger.warn(`提案执行失败 id=${row.id} tool=${row.toolKey}: ${message}`, error);
      return toProposalDto(
        await this.prisma.agentProposal.update({
          where: { id: row.id },
          data: { status: 'failed', errorMessage: previewText(message, 500) },
          include: PROPOSAL_INCLUDE,
        }),
      );
    }
  }

  private async apply(
    viewer: Viewer,
    toolKey: string,
    args: unknown,
    agentKey: string,
    runId: string | null,
  ): Promise<unknown> {
    const tool = findAgentTool(toolKey);
    if (!tool || tool.confirm !== 'proposal') {
      throw new BadRequestException(
        errorBody(400, ErrorCode.VALIDATION_ERROR, '该操作当前不被支持，请重新发起对话'),
      );
    }
    // 复验：库里的 args 是历史快照，工具 schema 可能已经收紧
    const parsed = tool.schema.parse(args);
    const controller = new AbortController();
    const ctx = this.contexts.create({
      viewer,
      runId: runId ?? undefined,
      agentKey,
      signal: controller.signal,
    });
    return tool.run(ctx, parsed as never);
  }

  private async mustOwn(viewer: Viewer, proposalId: string) {
    const row = await this.prisma.agentProposal.findFirst({
      where: { id: proposalId, userId: requireUserId(viewer) },
      // 带上 run.conversationId：幂等返回的 DTO 要与正常返回同形
      include: PROPOSAL_INCLUDE,
    });
    if (!row) {
      // 不区分「不存在」与「不是你的」，否则变成一条探测他人 id 的旁路
      throw new NotFoundException(errorBody(404, ErrorCode.NOT_FOUND, '没有找到这条提案'));
    }
    return row;
  }
}

const PROPOSAL_INCLUDE = { run: { select: { conversationId: true } } } as const;

export type ProposalRecord = {
  id: string;
  runId: string | null;
  agentKey: string;
  toolKey: string;
  args: unknown;
  summary: string;
  interaction?: unknown;
  status: string;
  appliedResult: unknown;
  errorMessage: string | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  run?: { conversationId: string | null } | null;
};

export function toProposalDto(row: ProposalRecord): AgentProposalDto {
  return {
    id: row.id,
    runId: row.runId,
    conversationId: row.run?.conversationId ?? null,
    agentKey: row.agentKey,
    toolKey: row.toolKey,
    summary: row.summary,
    status: row.status as AgentProposalStatus,
    args: row.args,
    interaction: parseInteraction(row.interaction),
    appliedResult: row.appliedResult ?? null,
    errorMessage: row.errorMessage,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function errorBody(statusCode: number, code: ErrorCode, message: string) {
  return { statusCode, code, message };
}

/** 库里的 interaction 是 Json：不合契约的历史行一律按「无交互」处理，不阻断批准 */
function parseInteraction(value: unknown): ProposalInteraction | null {
  const parsed = ProposalInteractionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * 把用户在提案卡上的选择 / 输入合并进工具入参。
 *
 * 安全边界：交互项只是「修改提案内容的受限入口」，不是新写入通道 ——
 * multiFilter 只能按预置下标筛已有列表，single 只能从预置选项里选，
 * text 只能写 args 里已声明的字段；合并后的 args 照旧过工具自己的 zod schema 复验。
 * 没有 interaction（历史提案 / 工具未声明）时 resolution 一律忽略，批准即原样执行。
 * 有 interaction 但客户端压根没提交 resolution 时也原样执行：前端的约定是
 * 「全选就不发」，把缺席当空选会把默认全选的正常批准报成 400。
 */
function mergeResolution(
  args: unknown,
  interactionRaw: unknown,
  resolution?: AgentProposalResolution,
): unknown {
  const interaction = parseInteraction(interactionRaw);
  if (!interaction) {
    return args;
  }
  if (!isRecord(args)) {
    throw new BadRequestException(
      errorBody(400, ErrorCode.VALIDATION_ERROR, '提案参数已损坏，请拒绝后重新发起'),
    );
  }
  const target = args[interaction.key];

  if (interaction.type === 'multiFilter') {
    if (!Array.isArray(target)) {
      throw new BadRequestException(
        errorBody(400, ErrorCode.VALIDATION_ERROR, '提案参数已损坏，请拒绝后重新发起'),
      );
    }
    const selected = resolution?.selected;
    // 未提交选择 = 原样批准（前端全选时不发 resolution）；显式发了空数组才是「全不勾」
    if (!selected) {
      return args;
    }
    const allowed = new Set(interaction.options.map((option) => option.value));
    if (selected.some((value) => !allowed.has(value))) {
      throw new BadRequestException(
        errorBody(400, ErrorCode.VALIDATION_ERROR, '选择里有不属于这条提案的选项'),
      );
    }
    const picked = new Set(selected);
    const filtered = target.filter((_, index) => picked.has(String(index)));
    if (filtered.length === 0) {
      throw new BadRequestException(errorBody(400, ErrorCode.VALIDATION_ERROR, '至少勾选一条'));
    }
    return { ...args, [interaction.key]: filtered };
  }

  // single / text：没有提交值就是没碰过控件，保留模型选定的原值
  const submitted = resolution?.value;
  if (submitted === undefined) {
    return args;
  }
  const value = submitted.trim();
  if (!value) {
    throw new BadRequestException(
      errorBody(400, ErrorCode.VALIDATION_ERROR, interaction.type === 'single' ? '请先选择一个选项' : '请先填写内容'),
    );
  }
  if (interaction.type === 'single') {
    if (!interaction.options.some((option) => option.value === value)) {
      throw new BadRequestException(
        errorBody(400, ErrorCode.VALIDATION_ERROR, '选择里有不属于这条提案的选项'),
      );
    }
    return { ...args, [interaction.key]: value };
  }
  if (value.length > interaction.maxLength) {
    throw new BadRequestException(
      errorBody(400, ErrorCode.VALIDATION_ERROR, `输入超过 ${interaction.maxLength} 字上限`),
    );
  }
  return { ...args, [interaction.key]: value };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
