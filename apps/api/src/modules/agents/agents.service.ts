import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AGENT_LIMITS,
  AgentAttachmentDtoSchema,
  AgentRunUsageSchema,
  ErrorCode,
  type AgentAttachmentDto,
  type AgentBudgetSettingsDto,
  type AgentCatalogDto,
  type AgentConversationDetailDto,
  type AgentConversationListDto,
  type AgentConversationListQuery,
  type AgentConversationModelDto,
  type AgentConversationTitleDto,
  type AgentProposalDto,
  type AgentProposalResolution,
  type AgentRunDto,
  type AgentRunStatus,
  type AgentStreamEvent,
  type AgentStepDto,
  type AgentStepKind,
  type AgentUsageDto,
  ToolResultPayloadSchema,
  type UpdateAgentBudgetInput,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { LlmModelConfigService } from '../llm/llm-model-config.service.js';
import { allAgentDefinitions, DIRECT_AGENT } from './registry/index.js';
import { listAgentToolCatalog } from './tools/registry.js';
import { AgentRunner, RUN_CANCELLED_CODE, type AgentRunRequest } from './runtime/agent-runner.js';
import { AuditService } from './runtime/audit.service.js';
import { AgentCheckpointerService } from './runtime/checkpointer.js';
import { applyUserBudgetOverrides } from './runtime/budget.js';
import { requireUserId } from './runtime/agent-context.js';
import { ProposalExecutor, toProposalDto } from './runtime/proposal-executor.js';
import { buildDecisionNote } from './runtime/decision-note.js';

/**
 * 智能体的对外编排层：能力清单、会话历史、用量、提案、取消。
 *
 * 对话本身（`chat`）只是一层薄转发 —— 一次 run 的装配、预算、并发、收尾都在
 * `runtime/agent-runner.ts` 里，因为那些步骤的正确性强依赖执行顺序，拆开反而看不清。
 * 这里的方法都是**只读或窄写**，一律先按 viewer 收窄归属再查库，
 * 他人的资源 id 与不存在的 id 给同一个 404。
 */
@Injectable()
export class AgentsService {
  private readonly logger = new Logger(AgentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly models: LlmModelConfigService,
    private readonly runner: AgentRunner,
    private readonly audit: AuditService,
    private readonly proposals: ProposalExecutor,
    private readonly checkpointer: AgentCheckpointerService,
  ) {}

  /** 驱动一次对话；SSE 帧的写出与断连由 controller 持有 */
  chat(request: AgentRunRequest): Promise<void> {
    return this.runner.stream(request);
  }

  /**
   * 能力清单：前端据此渲染「能做什么 / 为什么现在不能用」。
   *
   * `unavailableReason` 只覆盖服务端**能确定**判定的两件事：这个智能体被用户停用、
   * 以及没有可用的聊天模型。「模型是否支持 tool calling」判不了 —— 四家兼容端点都要
   * 真实调用才知道，靠 modelId 猜一个正则会给出错误的可用性结论，不如让它照常 available、
   * 在 run 失败时给出可读原因。
   */
  async getCatalog(viewer: Viewer): Promise<AgentCatalogDto> {
    const userId = requireUserId(viewer);
    const [enabled, bindings] = await Promise.all([
      this.settings.isAgentsEnabled(),
      this.prisma.agentSetting.findMany({
        where: { userId },
        select: { agentKey: true, enabled: true, modelConfigId: true },
      }),
    ]);
    const byKey = new Map(bindings.map((row) => [row.agentKey, row]));
    const modelReady = await this.models.hasUsableChatModel(
      userId,
      byKey.get(DIRECT_AGENT.key)?.modelConfigId ?? undefined,
    );
    // 预算已按用户分层（站点默认 + 用户自定义），catalog 展示的是该用户的生效值
    const limits = await this.runner.effectiveBudget(userId);

    return {
      enabled,
      items: allAgentDefinitions().map((definition) => {
        const binding = byKey.get(definition.key);
        const disabled = binding ? !binding.enabled : false;
        return {
          key: definition.key,
          title: definition.title,
          description: definition.description,
          available: !disabled && modelReady,
          unavailableReason: disabled
            ? '你在智能体设置里停用了它'
            : modelReady
              ? undefined
              : '请先在「设置 → AI 模型」里保存一个模型并设为默认',
        };
      }),
      tools: listAgentToolCatalog(),
      limits: {
        maxSteps: limits.maxSteps,
        tokenBudget: limits.tokenBudget,
        wallClockMs: limits.wallClockMs,
        dailyTokenLimit: limits.dailyTokenLimit,
        maxMessageLength: AGENT_LIMITS.maxMessageLength,
      },
    };
  }

  /**
   * 会话列表：侧栏数据源，支持标题搜索与游标分页。
   *
   * 多取一行判断「还有没有下一页」，避免为翻页再跑一次 count；
   * 总数仍按同一 where 统计，搜索时的「共 N 条」才是过滤后的口径。
   */
  async listConversations(viewer: Viewer, query: AgentConversationListQuery): Promise<AgentConversationListDto> {
    const userId = requireUserId(viewer);
    const keyword = query.q?.trim();
    const where = {
      userId,
      ...(keyword ? { title: { contains: keyword, mode: 'insensitive' as const } } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.agentConversation.findMany({
        where,
        // 次序键带上 id：同一毫秒更新的两条会话也要有稳定顺序，游标续页才不重不漏
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          title: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { runs: true } },
          runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true } },
        },
      }),
      this.prisma.agentConversation.count({ where }),
    ]);

    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;

    return {
      total,
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      items: page.map((row) => ({
        id: row.id,
        title: row.title,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        runCount: row._count.runs,
        lastStatus: (row.runs[0]?.status as AgentRunStatus | undefined) ?? null,
      })),
    };
  }

  /**
   * 会话回放。正文来自 `agent_runs`（inputPreview + answer）而不是 LangGraph 的 checkpoint：
   * 后者的序列化格式是 SDK 内部约定，拿它当数据来源等于把版本升级的风险转嫁给前端。
   */
  async getConversation(viewer: Viewer, conversationId: string): Promise<AgentConversationDetailDto> {
    const userId = requireUserId(viewer);
    const conversation = await this.prisma.agentConversation.findFirst({
      where: { id: conversationId, userId },
      select: {
        id: true,
        title: true,
        modelConfigId: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { runs: true } },
        runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true } },
      },
    });
    if (!conversation) {
      throw this.conversationNotFound();
    }

    const runs = await this.prisma.agentRun.findMany({
      where: { conversationId, userId },
      orderBy: { startedAt: 'asc' },
      include: {
        steps: { orderBy: { index: 'asc' } },
        proposals: { orderBy: { createdAt: 'asc' }, include: { run: { select: { conversationId: true } } } },
      },
    });

    return {
      conversation: {
        id: conversation.id,
        title: conversation.title,
        createdAt: conversation.createdAt.toISOString(),
        updatedAt: conversation.updatedAt.toISOString(),
        runCount: conversation._count.runs,
        lastStatus: (conversation.runs[0]?.status as AgentRunStatus | undefined) ?? null,
      },
      // 会话级模型记忆：前端切换会话时拿它初始化模型选择器
      modelConfigId: conversation.modelConfigId,
      runs: runs.map((run) => ({
        ...toRunDto(run),
        steps: run.steps.map(toStepDto),
        proposals: run.proposals.map((proposal) => toProposalDto(proposal)),
      })),
    };
  }

  /**
   * 记住这条会话用哪个模型（会话级模型记忆）。
   *
   * 模型不是「全局偏好」而是「这条会话用谁回答」：用户同时维护多条会话时，
   * A 用推理模型问代码、B 用便宜模型问琐事，模型跟着会话走才不用每次来回切。
   * null = 改回跟随「设置 → AI 模型」里的默认模型。
   *
   * 只写 modelConfigId 一个字段，并显式把 updatedAt 写回原值 ——
   * `@updatedAt` 只在行被写时推进，而会话列表靠它排「最近聊过的那条」，
   * 换模型不算一次对话，不该把这条会话顶到最前。
   */
  async updateConversationModel(
    viewer: Viewer,
    conversationId: string,
    modelConfigId: string | null,
  ): Promise<AgentConversationModelDto> {
    const userId = requireUserId(viewer);
    const conversation = await this.prisma.agentConversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true, updatedAt: true },
    });
    if (!conversation) {
      throw this.conversationNotFound();
    }

    if (modelConfigId) {
      // 指向他人配置与指向不存在的配置同构返回 404，不泄露该 id 是否存在
      const owned = await this.prisma.llmModelConfig.findFirst({
        where: { id: modelConfigId, userId },
        select: { id: true },
      });
      if (!owned) {
        throw new NotFoundException({
          statusCode: 404,
          code: ErrorCode.NOT_FOUND,
          message: '没有找到这个模型配置',
        });
      }
    }

    await this.prisma.agentConversation.update({
      where: { id: conversation.id },
      data: { modelConfigId, updatedAt: conversation.updatedAt },
    });
    return { modelConfigId };
  }

  /**
   * 改会话标题。
   *
   * 标题只是给人看的名字，不影响会话内容与模型选择，所以写得很窄：
   * 只改 title 一个字段，并显式回写 updatedAt —— 改标题不是一次对话，
   * 不该把这条会话顶到「最近聊过」的最前。
   */
  async updateConversationTitle(
    viewer: Viewer,
    conversationId: string,
    title: string,
  ): Promise<AgentConversationTitleDto> {
    const userId = requireUserId(viewer);
    const conversation = await this.prisma.agentConversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true, updatedAt: true },
    });
    if (!conversation) {
      throw this.conversationNotFound();
    }

    // 换行与连续空白压成空格：标题在侧栏与页头都是单行展示
    const next = title.replace(/\s+/g, " ").trim();
    await this.prisma.agentConversation.update({
      where: { id: conversation.id },
      data: { title: next, updatedAt: conversation.updatedAt },
    });
    return { title: next };
  }

  /**
   * 删掉一条会话，连同它的对话内容一起抹掉。
   *
   * 删除顺序有讲究：
   * 1. 先停掉在飞的 run —— 否则它收尾时还会往一条已经没了的会话上写状态；
   * 2. 再删 run（steps 随外键级联删）—— runs 的外键是 SET NULL，反过来先删会话的话，
   *    run 会变成查不回来的孤儿，而它的正文还留在库里；
   * 3. 最后删会话本身，以及 LangGraph 的会话记忆（thread_id = 会话 id）。
   *
   * 待确认的提案也一起删：它的内容属于这条会话，留下来就是一份没人认领的写操作。
   */
  async deleteConversation(viewer: Viewer, conversationId: string): Promise<void> {
    const userId = requireUserId(viewer);
    const conversation = await this.prisma.agentConversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true },
    });
    if (!conversation) {
      throw this.conversationNotFound();
    }

    const running = await this.prisma.agentRun.findMany({
      where: { conversationId: conversation.id, userId, status: { in: ['queued', 'running'] } },
      select: { id: true },
    });
    for (const run of running) {
      this.runner.cancel(userId, run.id);
    }

    await this.prisma.agentProposal.deleteMany({
      where: { userId, run: { conversationId: conversation.id } },
    });
    await this.prisma.agentRun.deleteMany({ where: { conversationId: conversation.id, userId } });
    await this.prisma.agentConversation.delete({ where: { id: conversation.id } });

    // LangGraph 的会话记忆：会话没了，记忆留着只是占地方的孤儿数据
    await this.checkpointer.deleteThread(conversation.id);
  }

  /**
   * 取消一条 run。
   *
   * 幂等：已经结束的 run 再点一次「停止」不会报错，只回当前状态。
   * 特例是库里写着 `running` 但本进程没有对应的在飞 run —— 那只可能是进程重启留下的孤儿，
   * 直接落成 cancelled，否则前端会一直显示「运行中」。
   */
  async cancelRun(viewer: Viewer, runId: string): Promise<AgentRunDto> {
    const userId = requireUserId(viewer);
    const found = await this.prisma.agentRun.findFirst({
      where: { id: runId, userId },
      select: { id: true, status: true },
    });
    if (!found) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '没有找到这次运行',
      });
    }

    if (!this.runner.cancel(userId, runId) && found.status === 'running') {
      this.logger.warn(`run=${runId} 标记为运行中但本进程没有在飞，按已取消收尾`);
      await this.prisma.agentRun.update({
        where: { id: runId },
        data: {
          status: 'cancelled',
          errorCode: RUN_CANCELLED_CODE,
          errorMessage: '这次运行已经不在进行中了',
          finishedAt: new Date(),
        },
      });
    }

    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: RUN_SELECT,
    });
    if (!run) {
      throw this.conversationNotFound();
    }
    return toRunDto(run);
  }

  listProposals(viewer: Viewer): Promise<AgentProposalDto[]> {
    return this.proposals.listPending(viewer);
  }

  approveProposal(
    viewer: Viewer,
    proposalId: string,
    resolution?: AgentProposalResolution,
  ): Promise<AgentProposalDto> {
    return this.proposals.approve(viewer, proposalId, resolution);
  }

  rejectProposal(viewer: Viewer, proposalId: string, note?: string): Promise<AgentProposalDto> {
    return this.proposals.reject(viewer, proposalId, note);
  }

  /**
   * 提案全部定论后，把决策结果回喂给模型生成一句总结（SSE）。
   *
   * 写操作在 proposal-executor 里落库，模型对「批了之后发生了什么」一无所知；
   * 靠前端拼一条「已执行」提示条既不像对话也经不起追问。这里把未回喂过的
   * 终态提案压成一条注入消息，在同一条会话里开一轮 internal run 让模型自己收口。
   *
   * 两条节流：
   * - 会话里还有未过期 pending 时直接收工（堆叠卡批到最后一张才总结，也避免
   *   总结 run 被 assertNoPendingProposal 拦成 409）；
   * - 只有 run.finished 状态为 succeeded 才回写 decisionSummarized，失败的总结
   *   不盖章，下一次 settle 会把同一批结果补上。
   *
   * 返回 false = 本轮没有开跑（还有 pending / 没有新决策），controller 据此回 204。
   */
  async settleProposals(
    viewer: Viewer,
    conversationId: string,
    stream: { signal: AbortSignal; onEvent: (event: AgentStreamEvent) => void },
  ): Promise<boolean> {
    const userId = requireUserId(viewer);
    const conversation = await this.prisma.agentConversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true },
    });
    if (!conversation) {
      throw this.conversationNotFound();
    }

    const pending = await this.prisma.agentProposal.findFirst({
      where: {
        userId,
        status: 'pending',
        run: { conversationId },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (pending) {
      return false;
    }

    const rows = await this.prisma.agentProposal.findMany({
      where: {
        userId,
        decisionSummarized: false,
        run: { conversationId },
        status: { in: ['applied', 'failed', 'rejected'] },
      },
      orderBy: { updatedAt: 'asc' },
      take: 20,
      select: {
        id: true,
        toolKey: true,
        summary: true,
        status: true,
        errorMessage: true,
        appliedResult: true,
      },
    });
    if (rows.length === 0) {
      return false;
    }

    let succeeded = false;
    await this.runner.stream({
      viewer,
      message: buildDecisionNote(
        rows.map((row) => ({
          toolKey: row.toolKey,
          summary: row.summary,
          status: row.status as 'applied' | 'failed' | 'rejected',
          errorMessage: row.errorMessage,
          appliedResult: row.appliedResult,
        })),
      ),
      conversationId,
      internal: true,
      signal: stream.signal,
      onEvent: (event) => {
        if (event.type === 'run.finished' && event.status === 'succeeded') {
          succeeded = true;
        }
        stream.onEvent(event);
      },
    });

    if (succeeded) {
      await this.prisma.agentProposal.updateMany({
        where: { id: { in: rows.map((row) => row.id) }, decisionSummarized: false },
        data: { decisionSummarized: true },
      });
    }
    return true;
  }

  async getUsage(viewer: Viewer): Promise<AgentUsageDto> {
    const userId = requireUserId(viewer);
    const [daily, pendingProposals, limits] = await Promise.all([
      this.audit.sumDailyUsage(userId),
      this.proposals.countPending(viewer),
      this.runner.effectiveBudget(userId),
    ]);
    const totalTokens = daily.tokensIn + daily.tokensOut;
    const limit = limits.dailyTokenLimit;

    return {
      date: daily.date,
      tokensIn: daily.tokensIn,
      tokensOut: daily.tokensOut,
      totalTokens,
      runs: daily.runs,
      failedRuns: daily.failedRuns,
      dailyTokenLimit: limit,
      remainingTokens: Math.max(0, limit - totalTokens),
      pendingProposals,
    };
  }

  /**
   * 用户级 token 预算设置（GET /agent-budget）。
   *
   * 智能体走 BYO Key，token 费用由用户自担，所以单次预算与日额度允许用户任意自定义（正整数，不设上限、不设区间）；
   * 生效值在服务端统一由 applyUserBudgetOverrides 合成，这里只是把同一口径暴露给设置页。
   */
  async getBudgetSettings(viewer: Viewer): Promise<AgentBudgetSettingsDto> {
    const userId = requireUserId(viewer);
    const [site, user] = await Promise.all([
      this.settings.getAgentRuntimeLimits(),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { agentTokenBudget: true, agentDailyTokenLimit: true },
      }),
    ]);
    return this.toBudgetDto(site, user);
  }

  /** PATCH /agent-budget：null = 清除自定义跟随站点默认；正整数直接落库，不再受站点上限抦截 */
  async updateBudgetSettings(
    viewer: Viewer,
    input: UpdateAgentBudgetInput,
  ): Promise<AgentBudgetSettingsDto> {
    const userId = requireUserId(viewer);
    const site = await this.settings.getAgentRuntimeLimits();
    const data: { agentTokenBudget?: number | null; agentDailyTokenLimit?: number | null } = {};
    if (input.tokenBudget !== undefined) {
      data.agentTokenBudget = input.tokenBudget;
    }
    if (input.dailyTokenLimit !== undefined) {
      data.agentDailyTokenLimit = input.dailyTokenLimit;
    }
    if (Object.keys(data).length > 0) {
      await this.prisma.user.update({ where: { id: userId }, data });
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { agentTokenBudget: true, agentDailyTokenLimit: true },
    });
    return this.toBudgetDto(site, user);
  }

  private toBudgetDto(
    site: Awaited<ReturnType<SettingsService['getAgentRuntimeLimits']>>,
    user: { agentTokenBudget: number | null; agentDailyTokenLimit: number | null } | null,
  ): AgentBudgetSettingsDto {
    const effective = applyUserBudgetOverrides(site, {
      tokenBudget: user?.agentTokenBudget ?? null,
      dailyTokenLimit: user?.agentDailyTokenLimit ?? null,
    });
    return {
      tokenBudget: user?.agentTokenBudget ?? null,
      dailyTokenLimit: user?.agentDailyTokenLimit ?? null,
      effective: {
        tokenBudget: effective.tokenBudget,
        dailyTokenLimit: effective.dailyTokenLimit,
      },
      siteDefaults: {
        tokenBudget: site.tokenBudgetCap,
        dailyTokenLimit: site.dailyTokenLimitCap,
      },
    };
  }

  private conversationNotFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '没有找到这个会话',
    });
  }
}

/** 会话列表的默认页长与游标口径见 AgentConversationListQuerySchema */

const RUN_SELECT = {
  id: true,
  conversationId: true,
  status: true,
  inputPreview: true,
  inputAttachments: true,
  answer: true,
  usage: true,
  errorCode: true,
  errorMessage: true,
  startedAt: true,
  finishedAt: true,
} as const;

type RunRow = {
  id: string;
  conversationId: string | null;
  status: string;
  inputPreview: string;
  inputAttachments: unknown;
  answer: string;
  usage: unknown;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: Date;
  finishedAt: Date | null;
};

type StepRow = {
  id: string;
  index: number;
  agentKey: string;
  kind: string;
  toolKey: string | null;
  argsPreview: string | null;
  resultPreview: string | null;
  resultPayload: unknown;
  ok: boolean;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  createdAt: Date;
};

/**
 * `usage` 是 Json，历史行可能缺字段：走 `AgentRunUsageSchema` 补默认值，
 * 而不是在这里手写 `?? 0` —— 契约已经改了口径时只有一处会跟着错。
 */
function toRunDto(row: RunRow): AgentRunDto {
  return {
    id: row.id,
    conversationId: row.conversationId,
    status: row.status as AgentRunStatus,
    inputPreview: row.inputPreview,
    attachments: parseAttachments(row.inputAttachments),
    answer: row.answer,
    usage: AgentRunUsageSchema.parse(row.usage ?? {}),
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
}

/**
 * inputAttachments 是 Json 列：旧行可能没有、也可能被手工改坏。
 * 解不出来就当没有图，比起让整条会话回放 500 更合理。
 */
function parseAttachments(value: unknown): AgentAttachmentDto[] {
  const parsed = AgentAttachmentDtoSchema.array().safeParse(value ?? []);
  return parsed.success ? parsed.data : [];
}

function toStepDto(row: StepRow): AgentStepDto {
  return {
    id: row.id,
    index: row.index,
    agentKey: row.agentKey,
    kind: row.kind as AgentStepKind,
    toolKey: row.toolKey,
    argsPreview: row.argsPreview,
    resultPreview: row.resultPreview,
    // Json 列可能被手工改坏 / 旧版形状：解不出契约就当无载荷，不拖垮整条回放
    payload: ToolResultPayloadSchema.safeParse(row.resultPayload).data ?? null,
    ok: row.ok,
    latencyMs: row.latencyMs,
    tokensIn: row.tokensIn,
    tokensOut: row.tokensOut,
    createdAt: row.createdAt.toISOString(),
  };
}
