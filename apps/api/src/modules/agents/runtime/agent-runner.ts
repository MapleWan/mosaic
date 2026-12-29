import { BadRequestException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AgentStreamEventSchema,
  ErrorCode,
  type AgentAttachmentDto,
  type AgentImageInput,
  type AgentPageContext,
  type AgentMention,
  type AgentRunStatus,
  type AgentRunUsage,
  type AgentStreamEvent,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import type { UploadedFileLike } from '../../../common/http/uploaded-file.js';
import { ImagesService } from '../../images/images.service.js';
import { ChatModelFactory } from '../../llm/chat-model.factory.js';
import { SettingsService } from '../../settings/settings.service.js';
import { DIRECT_AGENT } from '../registry/index.js';
import { readMessageUsage } from '../graph/usage.js';
import { buildSupervisorGraph } from '../graph/supervisor.graph.js';
import type { SupervisorStateType } from '../graph/supervisor.state.js';
import type { ProposalRecorder, SupervisorRunDeps } from '../graph/deps.js';
import { AuditService, type RunAuditRecorder } from './audit.service.js';
import { AgentCheckpointerService } from './checkpointer.js';
import { AgentContextFactory } from './agent-context.js';
import {
  applyUserBudgetOverrides,
  RunBudget,
  type AgentBudgetConfig,
  type AgentSiteLimits,
  type BudgetSnapshot,
} from './budget.js';
import { AgentConcurrencyLimiter } from './concurrency.js';
import { previewText } from './preview.js';
import { ProposalExecutor } from './proposal-executor.js';

/**
 * 一次 run 的运行时装配。
 *
 * 顺序是刻意排的：**所有能在开跑前判定的失败，都在写 SSE 头之前抛出**。
 * 并发满了、日配额用尽、没有可用模型、会话不属于这个用户 —— 这四类都该是一个正常的
 * JSON 错误响应（429 / 404 / 503），而不是让前端对着一条已经打开的流猜错误。
 * 只有真正进了图之后的失败，才用 run.failed 事件表达。
 *
 * 另一条：`release()` 放在 finally。run 挂在半路而不归还并发令牌，是让整个站点
 * 对这个人永久 429 的那种 bug。
 */
@Injectable()
export class AgentRunner {
  private readonly logger = new Logger(AgentRunner.name);
  private readonly limiter = new AgentConcurrencyLimiter();
  /**
   * 本进程内正在跑的 run。取消要靠它，但它同时是「这个 run 已经结束」的证据：
   * 收尾时必须删掉，否则 `POST /runs/:id/cancel` 会对一条早就落库的 run 再 abort 一次。
   */
  private readonly inFlight = new Map<string, InFlightRun>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly models: ChatModelFactory,
    private readonly contexts: AgentContextFactory,
    private readonly checkpointer: AgentCheckpointerService,
    private readonly proposals: ProposalExecutor,
    private readonly settings: SettingsService,
    private readonly images: ImagesService,
  ) {}

  get concurrency() {
    return this.limiter.snapshot();
  }

  /**
   * 某用户当前生效的 run 预算：站点（DB → env → 默认）+ 用户自定义 clamp。
   * catalog / usage / 开跑前的闸门都走这里，保证前后端看到的是同一个口径。
   */
  async effectiveBudget(userId: string): Promise<AgentBudgetConfig> {
    const site = await this.settings.getAgentRuntimeLimits();
    return this.budgetFor(userId, site);
  }

  private async budgetFor(userId: string, site: AgentSiteLimits): Promise<AgentBudgetConfig> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { agentTokenBudget: true, agentDailyTokenLimit: true },
    });
    return applyUserBudgetOverrides(site, {
      tokenBudget: user?.agentTokenBudget ?? null,
      dailyTokenLimit: user?.agentDailyTokenLimit ?? null,
    });
  }

  /**
   * 取消一条正在跑的 run。
   *
   * 归属校验在这里做，不信 controller 传进来的参数：`inFlight` 里的 userId 与请求者
   * 不一致时等同于「不存在」，返回 false 让上层按普通 404 处理，不暴露别人的 run 是否存在。
   */
  cancel(userId: string, runId: string): boolean {
    const active = this.inFlight.get(runId);
    if (!active || active.userId !== userId) {
      return false;
    }
    active.controller.abort(CANCELLED_BY_USER);
    return true;
  }

  private async acquire(userId: string) {
    // 并发闸门阈值已入库（管理后台可改），每次开跑前读当前生效值，改完下一个请求就生效
    const site = await this.settings.getAgentRuntimeLimits();
    const acquired = this.limiter.tryAcquire(userId, {
      userConcurrency: site.userConcurrency,
      globalConcurrency: site.globalConcurrency,
      retryAfterSeconds: site.busyRetryAfterSeconds,
    });
    if (!acquired.acquired) {
      throw new AgentBusyError(acquired.reason, acquired.retryAfterSeconds);
    }
    return { lease: acquired.lease, site };
  }

  private async startBudget(userId: string, site: AgentSiteLimits) {
    const [daily, budgetConfig] = await Promise.all([
      this.audit.sumDailyUsage(userId),
      this.budgetFor(userId, site),
    ]);
    const budget = new RunBudget(budgetConfig, daily.tokensIn + daily.tokensOut);
    if (budget.isDailyQuotaExhausted()) {
      throw new HttpException(
        {
          statusCode: 429,
          code: ErrorCode.AGENT_BUDGET_EXCEEDED,
          message: '今天的智能体用量已经用完，明天会重置',
        },
        429,
      );
    }
    return budget;
  }

  /** 单轮只读分析与对话共用并发、额度及审计，不创建会话，不向审计表复制私人素材。 */
  async analyze<T>(userId: string, task: {
    name: string;
    system: string;
    input: string;
    parse: (text: string) => T;
  }): Promise<T> {
    const { lease, site } = await this.acquire(userId);
    try {
      const budget = await this.startBudget(userId, site);
      const { model, meta } = await this.models.create({ userId, streaming: false });
      const limits = budget.limitsSnapshot;
      const available = Math.min(meta.contextWindow, limits.tokenBudget,
        limits.dailyTokenLimit - budget.dailyUsedBeforeRun);
      // 中文摘要按字符预留输入空间，限制单次输出，真实消耗以上游 usage 为准。
      const room = available - task.system.length - task.input.length - 128;
      if (room < 512 || !budget.reserveStep()) {
        throw new HttpException({
          code: ErrorCode.AGENT_BUDGET_EXCEEDED,
          message: '模型的上下文或可用额度不足，请检查模型和用量设置。',
        }, 429);
      }
      model.maxTokens = Math.min(room, 4096);
      const { recorder } = await this.audit.openRun({
        userId, conversationId: null, message: task.name,
      });
      let status: AgentRunStatus = 'failed';
      const signal = AbortSignal.timeout(limits.wallClockMs);
      try {
        const result = await model.invoke([
          { role: 'system', content: task.system },
          { role: 'user', content: task.input },
        ], { signal });
        const usage = readMessageUsage(result);
        budget.addUsage(usage.input, usage.output);
        const value = task.parse(result.text);
        status = 'succeeded';
        return value;
      } catch (error) {
        if (error instanceof HttpException) throw error;
        throw new HttpException({
          code: ErrorCode.AGENT_MODEL_UNAVAILABLE,
          message: signal.aborted ? '模型响应超时，请稍后重试' : userFacingFailure(error),
        }, 502);
      } finally {
        await recorder.finish({ status, usage: toUsage(budget.snapshot(), status) });
      }
    } finally {
      lease.release();
    }
  }

  async stream(request: AgentRunRequest): Promise<void> {
    const viewerUser = request.viewer.user;
    if (!request.viewer.authenticated || !viewerUser) {
      throw new HttpException(
        { statusCode: 401, code: ErrorCode.UNAUTHORIZED, message: '需要登录后才能使用智能体' },
        401,
      );
    }
    const userId = viewerUser.id;

    const { lease, site } = await this.acquire(userId);

    // 客户端断开与用户点「停止」汇成同一个 signal：图里只有一处判断 aborted，
    // 不必在每个节点问「这次 abort 是谁发起的」。
    const controller = new AbortController();
    const relayAbort = () => controller.abort(request.signal.reason);
    if (request.signal.aborted) {
      relayAbort();
    } else {
      request.signal.addEventListener('abort', relayAbort, { once: true });
    }

    try {
      await this.runGuarded(request, userId, controller, site);
    } finally {
      request.signal.removeEventListener('abort', relayAbort);
      lease.release();
    }
  }

  private async runGuarded(
    request: AgentRunRequest,
    userId: string,
    controller: AbortController,
    site: AgentSiteLimits,
  ): Promise<void> {
    const signal = controller.signal;
    const budget = await this.startBudget(userId, site);

    // 模型解析失败会让整个 run 无从开始，让它按原样抛（配置服务已给出 503 / AGENT_MODEL_UNAVAILABLE）
    const handle = await this.models.create({
      userId,
      modelConfigId: request.modelConfigId,
      streaming: true,
    });
    const conversation = await this.resolveConversation(userId, request);
    const conversationId = conversation.id;

    // 待确认的写操作必须先处理：否则模型带着旧上下文继续对话，用户会在两个状态之间来回
    await this.assertNoPendingProposal(userId, request.conversationId, conversationId);

    // 图片先落到图片库：库里存的是私有资产，会话回放只需 id 与地址，data URL 不进数据库
    const attachments = await this.persistAttachments(request.viewer, request.attachments);

    const { runId, recorder } = await this.audit.openRun({
      userId,
      conversationId,
      message: request.message,
      attachments,
      // 系统注入的决策简报不是用户说的话：回放时不配用户气泡
      internal: request.internal,
    });
    // 从这一行起 run 就是可取消的了；下面的 finally 是它唯一的退场路径
    this.inFlight.set(runId, { userId, controller });
    try {
      await this.executeRun({
        request,
        userId,
        runId,
        recorder,
        signal,
        conversation,
        conversationId,
        budget,
        model: handle.model,
      });
    } finally {
      this.inFlight.delete(runId);
    }
  }

  /**
   * 真正跑图并收尾。与 `runGuarded` 拆开只为了一个理由： inFlight 的注册与清除必须
   * 把整段执行包在 try/finally 里，否则一个中途抛错的 run 会让这个 slot 永久泄漏。
   */
  private async executeRun(input: {
    request: AgentRunRequest;
    userId: string;
    runId: string;
    recorder: RunAuditRecorder;
    signal: AbortSignal;
    conversation: { id: string; title: string };
    conversationId: string;
    budget: RunBudget;
    model: SupervisorRunDeps['model'];
  }): Promise<void> {
    const { request, userId, runId, recorder, signal, conversation, conversationId, budget } = input;
    let createdProposals = 0;
    const proposalRecorder = this.proposals.boundFor({ userId, runId });
    const proposalsForGraph: ProposalRecorder = {
      record: async (recordInput) => {
        const recorded = await proposalRecorder.record(recordInput);
        if (recorded) {
          createdProposals += 1;
        }
        return recorded;
      },
    };

    const ctx = this.contexts.create({
      viewer: request.viewer,
      runId,
      conversationId,
      agentKey: DIRECT_AGENT.key,
      signal,
    });
    // 工具调用只有事件没有 step 的话，刷新后轨迹就少一格 —— 绑在 ctx 上由工具层自己写
    ctx.onStep = (step) =>
      recorder.step({
        agentKey: ctx.agentKey,
        kind: 'tool',
        toolKey: step.toolKey,
        args: step.args,
        result: step.result,
        payload: step.payload ?? null,
        ok: step.ok,
        latencyMs: step.latencyMs,
      });
    const deps: SupervisorRunDeps = {
      ctx,
      model: input.model,
      budget,
      audit: recorder,
      message: request.message,
      attachments: request.attachments,
      requestedAgentKey: request.agentKey,
      pageContext: request.pageContext,
      mentions: request.mentions,
      proposals: proposalsForGraph,
    };

    request.onEvent({ type: 'run.started', runId, conversationId });

    let final: SupervisorStateType | null = null;
    try {
      const graph = buildSupervisorGraph(deps, this.checkpointer.get());
      const streamed = await graph.stream(
        {},
        {
          // thread_id = conversationId：会话记忆的唯一锚点，也因此必须校验归属后才能用它
          configurable: { thread_id: conversationId },
          streamMode: ['values', 'custom'],
          // 图层面的防死循环红线：比业务预算宽一档，让 RunBudget 先触顶给出可读文案
          recursionLimit: budget.limitsSnapshot.maxSteps + 10,
          signal,
        },
      );
      for await (const entry of streamed) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') {
          continue;
        }
        if (entry[0] === 'custom') {
          forwardEvent(request.onEvent, entry[1]);
        } else if (entry[0] === 'values') {
          final = entry[1] as SupervisorStateType;
        }
      }
    } catch (error) {
      await this.failRun({
        request,
        runId,
        recorder,
        budget,
        conversationId,
        signal,
        error,
      });
      return;
    }

    const snapshot = final?.budget ?? budget.snapshot();
    const status: AgentRunStatus = signal.aborted
      ? 'cancelled'
      : createdProposals > 0
        ? 'awaiting_confirm'
        : 'succeeded';
    const usage = toUsage(snapshot, status);
    const answer = final?.answer ?? '';

    await recorder.finish({
      status,
      usage,
      answer,
      errorCode: status === 'cancelled' ? RUN_CANCELLED_CODE : null,
      errorMessage: status === 'cancelled' ? cancelMessage(signal) : null,
    });
    // 会话列表按 updatedAt 排，本轮无论文本长短都要把活跃时间顶上去
    await this.touchConversation(conversation, answer);

    request.onEvent({ type: 'run.finished', runId, conversationId, status, usage, truncated: usage.truncated });
  }

  /**
   * 把 data URL 落成图片库记录。
   *
   * 走 ImagesService 而不是自己写对象：归属、sharp 真实格式校验、缩略图、失败回滚
   * 与编辑器上传是同一套；图片默认 private，会话回放时浏览器带着 cookie 就能读。
   * 这一步失败就整轮拒绝（400），不把半个请求交给模型。
   */
  private async persistAttachments(
    viewer: Viewer,
    attachments: AgentImageInput[] | undefined,
  ): Promise<AgentAttachmentDto[]> {
    if (!attachments || attachments.length === 0) {
      return [];
    }
    const files = attachments.map((attachment, index) => toUploadedFile(attachment, index));
    // source=agent：这些图只供会话回放，不进用户的写作素材库
    const images = await this.images.upload(files, undefined, 'private', viewer, 'agent');
    return images.map((image) => ({
      id: image.id,
      url: image.url,
      thumbUrl: image.thumbUrl,
      width: image.width,
      height: image.height,
    }));
  }

  /**
   * 会话里还有待确认的提案时拒绝开跑（409）。
   *
   * 不只看「本轮有没有提案」：一条待确认卡在历史里，用户接着提问会让模型既看不到
   * 也改不掉它，最后写出两份互相矛盾的记录。截止条件与服务端其它 pending 查询同口径
   * （expiresAt 为空视为不过期）。新会话不可能有 pending，直接跳过。
   */
  private async assertNoPendingProposal(
    userId: string,
    requestedConversationId: string | undefined,
    conversationId: string,
  ): Promise<void> {
    if (!requestedConversationId) return;
    const pending = await this.prisma.agentProposal.findFirst({
      where: {
        userId,
        status: 'pending',
        run: { conversationId },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (!pending) return;
    throw new HttpException(
      {
        statusCode: 409,
        code: ErrorCode.AGENT_PROPOSAL_PENDING,
        message: '有一条待确认的写操作，先批准或拒绝再继续对话',
      },
      409,
    );
  }

  /** 会话要么已存在且属于本人，要么由这里新建；两者都返回可用的 thread_id */
  private async resolveConversation(
    userId: string,
    request: AgentRunRequest,
  ): Promise<{ id: string; title: string }> {
    if (!request.conversationId) {
      const created = await this.prisma.agentConversation.create({
        data: {
          userId,
          // 只发了图没写字：标题得有个可辨认的种子，否则侧栏会出现一条空标题
          title: previewText(request.message, 60) || '图片提问',
          // 会话记住这一轮用的模型：草稿态切过模型时，这是它第一次落库的地方；
          // 没选过就是 null —— 新会话默认跟随「设置 → AI 模型」里的默认模型
          modelConfigId: request.modelConfigId ?? null,
        },
        select: { id: true, title: true },
      });
      return created;
    }
    const found = await this.prisma.agentConversation.findFirst({
      where: { id: request.conversationId, userId },
      select: { id: true, title: true },
    });
    if (!found) {
      // 别人的会话 id 与不存在的会话给同一个响应，否则这里会变成一条探测入口
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '没有找到这个会话',
      });
    }
    return found;
  }

  private async touchConversation(conversation: { id: string }, answer: string): Promise<void> {
    if (!answer) {
      return;
    }
    try {
      await this.prisma.agentConversation.update({
        where: { id: conversation.id },
        // 只推进活跃时间，不碰 title：用户可能在这一轮跑完之前改过标题，
        // 写回本轮开始时的快照会把那次编辑覆盖掉。
        // `updatedAt` 要显式写 —— `@updatedAt` 只在行真的被写时才会推进
        data: { updatedAt: new Date() },
      });
    } catch (error) {
      this.logger.warn(`会话活跃时间更新失败 conversation=${conversation.id}: ${describe(error)}`);
    }
  }

  private async failRun(input: {
    request: AgentRunRequest;
    runId: string;
    recorder: RunAuditRecorder;
    budget: RunBudget;
    conversationId: string;
    signal: AbortSignal;
    error: unknown;
  }): Promise<void> {
    const snapshot = input.budget.snapshot();
    const cancelled = input.signal.aborted;
    const status: AgentRunStatus = cancelled ? 'cancelled' : 'failed';
    // 取消的文案要跟落库的那条一致：前端会把 run.failed 的 message 直接画进气泡，
    // 把用户自己按下的「停止」报成「稍后再试」是一种误导。
    const message = cancelled ? cancelMessage(input.signal) : userFacingFailure(input.error);
    await input.recorder.finish({
      status,
      usage: toUsage(snapshot, status),
      answer: '',
      errorCode: cancelled ? RUN_CANCELLED_CODE : ErrorCode.INTERNAL_ERROR,
      errorMessage: cancelled ? cancelMessage(input.signal) : message,
    });
    input.request.onEvent({
      type: 'run.failed',
      runId: input.runId,
      conversationId: input.conversationId,
      code: cancelled ? RUN_CANCELLED_CODE : ErrorCode.INTERNAL_ERROR,
      message,
    });
    this.logger.warn(`run=${input.runId} 失败（${status}）：${describe(input.error)}`);
  }
}

export type AgentRunRequest = {
  viewer: Viewer;
  message: string;
  /** 提问附带的图片：data URL，转发给模型的同时会落一份到图片库 */
  attachments?: AgentImageInput[];
  conversationId?: string;
  agentKey?: string;
  modelConfigId?: string;
  /** 「就当前页面提问」的页面标识；透传给 intake 注入，不参与审计正文 */
  pageContext?: AgentPageContext;
  /** 消息里 @ 显式点名的内容；同样只透传给 intake 注入 */
  mentions?: AgentMention[];
  /**
   * 系统注入而非用户发言（settle 的决策简报）：模型照常看到 message 作为
   * HumanMessage 进入会话，但 run 行不存 inputPreview，回放时也就没有用户气泡。
   */
  internal?: boolean;
  signal: AbortSignal;
  onEvent: (event: AgentStreamEvent) => void;
};

type InFlightRun = { userId: string; controller: AbortController };

/**
 * 主动取消的 abort reason。
 *
 * 靠引用相等而不是比字符串：客户端断开与用户点「停止」都会让 signal.aborted 为 true，
 * 但只有后者能写成「你取消了这次运行」—— 把前者也说成用户主动取消会让失败日志失去意义。
 */
const CANCELLED_BY_USER = Symbol('agent-run-cancelled-by-user');

function cancelMessage(signal: AbortSignal): string {
  return signal.reason === CANCELLED_BY_USER ? '你取消了这次运行' : '客户端在中途关闭了连接';
}

/** 客户端断开属于正常收尾，不是业务错误；ErrorCode 里没有这一档，单独用字面量落库 */
export const RUN_CANCELLED_CODE = 'CANCELLED';

/** base64 图片 data URL；只收这一种，text/svg 之类一律不认 */
const BASE64_IMAGE_DATA_URL = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/;

/**
 * data URL → UploadedFileLike，交给图片库的同一个校验管线。
 *
 * 不信任客户端报的 mime：真正的格式判定在 sharp 那一步，这里只把字节拆出来。
 */
function toUploadedFile(attachment: AgentImageInput, index: number): UploadedFileLike {
  const match = BASE64_IMAGE_DATA_URL.exec(attachment.dataUrl.trim());
  const buffer = match ? Buffer.from(match[2], 'base64') : null;
  if (!match || !buffer || buffer.byteLength === 0) {
    throw new BadRequestException({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: `第 ${index + 1} 张图片读不出来，换一张再试`,
    });
  }
  return {
    fieldname: 'files',
    originalname: attachment.name?.trim() || `agent-image-${index + 1}`,
    encoding: 'base64',
    mimetype: match[1],
    size: buffer.byteLength,
    buffer,
  };
}

/** 并发闸门拒绝：带 Retry-After 交给 controller 写头 */
export class AgentBusyError extends HttpException {
  readonly retryAfterSeconds: number;
  readonly scope: 'user' | 'global';

  constructor(scope: 'user' | 'global', retryAfterSeconds: number) {
    super(
      {
        statusCode: 429,
        code: ErrorCode.AGENT_BUSY,
        message:
          scope === 'user'
            ? '你同时发起的对话已经排满了，稍等一下再发'
            : '智能体现在比较忙，请稍后再发',
      },
      429,
    );
    this.scope = scope;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function toUsage(snapshot: BudgetSnapshot, status: AgentRunStatus): AgentRunUsage {
  return {
    steps: snapshot.steps,
    tokensIn: snapshot.tokensIn,
    tokensOut: snapshot.tokensOut,
    wallClockMs: snapshot.wallClockMs,
    truncated: snapshot.stopReason !== null,
    stopReason: status === 'cancelled' ? 'cancelled' : (snapshot.stopReason ?? null),
  };
}

/**
 * 只转发契约里声明过的事件。
 *
 * custom 通道是开放的，任何节点都能往里塞东西；不校验就等于把 LangGraph 的内部结构直递给前端。
 * 校验失败只丢弃并记日志 —— 一个多余的可观测性事件不该让用户看到半截回答。
 */
function forwardEvent(onEvent: (event: AgentStreamEvent) => void, value: unknown): void {
  const parsed = AgentStreamEventSchema.safeParse(value);
  if (!parsed.success) {
    return;
  }
  onEvent(parsed.data);
}

/** 失败说明要能给用户看，又不能漏出上游细节 */
function userFacingFailure(error: unknown): string {
  const message = describe(error);
  if (/recursion/i.test(message)) {
    return '这一步绕得太远，我先停下来了';
  }
  if (/401|invalid api key|authentication/i.test(message)) {
    return '模型密钥似乎不可用，请去 AI 模型设置里检查一下';
  }
  if (/429|rate limit|overloaded/i.test(message)) {
    return '模型那边暂时限流了，过一会儿再试';
  }
  if (/connection|fetch failed|network|timeout/i.test(message)) {
    return '连不上模型服务，检查一下 AI 模型设置里的接口地址';
  }
  return '智能体刚才没能完成，稍后再试一次';
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
