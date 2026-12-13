import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AGENT_LIMITS,
  AGENT_SETTING_BOUNDS,
  AgentRunUsageSchema,
  ErrorCode,
  type AgentBudgetSettingsDto,
  type AgentCatalogDto,
  type AgentConversationDetailDto,
  type AgentConversationListDto,
  type AgentProposalDto,
  type AgentRunDto,
  type AgentRunStatus,
  type AgentStepDto,
  type AgentStepKind,
  type AgentUsageDto,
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
import { applyUserBudgetOverrides } from './runtime/budget.js';
import { requireUserId } from './runtime/agent-context.js';
import { ProposalExecutor, toProposalDto } from './runtime/proposal-executor.js';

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

  async listConversations(viewer: Viewer): Promise<AgentConversationListDto> {
    const userId = requireUserId(viewer);
    const [rows, total] = await Promise.all([
      this.prisma.agentConversation.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        take: CONVERSATIONS_PER_PAGE,
        select: {
          id: true,
          title: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { runs: true } },
          runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true } },
        },
      }),
      this.prisma.agentConversation.count({ where: { userId } }),
    ]);

    return {
      total,
      items: rows.map((row) => ({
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
      runs: runs.map((run) => ({
        ...toRunDto(run),
        steps: run.steps.map(toStepDto),
        proposals: run.proposals.map((proposal) => toProposalDto(proposal)),
      })),
    };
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

  approveProposal(viewer: Viewer, proposalId: string): Promise<AgentProposalDto> {
    return this.proposals.approve(viewer, proposalId);
  }

  rejectProposal(viewer: Viewer, proposalId: string, note?: string): Promise<AgentProposalDto> {
    return this.proposals.reject(viewer, proposalId, note);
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
   * 智能体走 BYO Key，token 费用由用户自担，所以单次预算与日额度允许用户在站点天花板内自定义；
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

  /** PATCH /agent-budget：null = 清除自定义跟随站点默认；超站点上限直接 400，不静默夹取 */
  async updateBudgetSettings(
    viewer: Viewer,
    input: UpdateAgentBudgetInput,
  ): Promise<AgentBudgetSettingsDto> {
    const userId = requireUserId(viewer);
    const site = await this.settings.getAgentRuntimeLimits();
    const data: { agentTokenBudget?: number | null; agentDailyTokenLimit?: number | null } = {};
    if (input.tokenBudget !== undefined) {
      if (input.tokenBudget !== null && input.tokenBudget > site.tokenBudgetCap) {
        throw new BadRequestException({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: `单次预算不能超过站点上限 ${site.tokenBudgetCap}`,
        });
      }
      data.agentTokenBudget = input.tokenBudget;
    }
    if (input.dailyTokenLimit !== undefined) {
      if (input.dailyTokenLimit !== null && input.dailyTokenLimit > site.dailyTokenLimitCap) {
        throw new BadRequestException({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: `每日额度不能超过站点上限 ${site.dailyTokenLimitCap}`,
        });
      }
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
      caps: {
        tokenBudget: site.tokenBudgetCap,
        dailyTokenLimit: site.dailyTokenLimitCap,
      },
      floors: {
        tokenBudget: AGENT_SETTING_BOUNDS.tokenBudget.min,
        dailyTokenLimit: AGENT_SETTING_BOUNDS.dailyTokenLimit.min,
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

/** 会话列表一页够用即可：一期没有分页 UI，多了反而让首屏变慢 */
const CONVERSATIONS_PER_PAGE = 30;

const RUN_SELECT = {
  id: true,
  conversationId: true,
  status: true,
  inputPreview: true,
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
    answer: row.answer,
    usage: AgentRunUsageSchema.parse(row.usage ?? {}),
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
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
    ok: row.ok,
    latencyMs: row.latencyMs,
    tokensIn: row.tokensIn,
    tokensOut: row.tokensOut,
    createdAt: row.createdAt.toISOString(),
  };
}
