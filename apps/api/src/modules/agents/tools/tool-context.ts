import type {
  ApplyTodoTemplateInput,
  ApplyTodoTemplateResultDto,
  CheckinInput,
  CheckinResultDto,
  CreateTodosInput,
  CreateTodosResultDto,
  DailyEntryDto,
  DailyTodoTemplateDto,
  JournalDayDto,
  JournalTimelineDto,
  JournalTimelineQuery,
  JournalTodayDto,
  KnowledgeSearchDto,
  KnowledgeSearchInput,
  NoteActivityDto,
  PostActivityDto,
  PostContentDto,
  PostListDto,
  PostSearchDto,
  ProposalInteraction,
  SaveDayInput,
  SeriesReadDto,
  StickyNoteDto,
  TodoItemDto,
  ToolKey,
  ToolResultPayload,
  UpdateTodoInput,
  Viewer,
} from '@maple/shared';

/**
 * 工具运行期上下文。
 *
 * 安全红线：`viewer` 只能活在这个对象里 —— 它既不进 LangGraph 的 state（会被 checkpoint
 * 序列化进 `checkpoints` 表），也不进工具的入参 schema（会被模型看到、被用户改写）。
 *
 * 传递方式是「每次 run 重新构造工具，用闭包绑住 ctx」，而不是走 `config.context`：
 * spike 已验证 `config.context` 能到达 `runtime.context`，但那条路径要求 SDK 不做 schema
 * 收窄（contextSchema 默认会剥掉未声明的键），一旦哪天加了 contextSchema 就可能静默丢
 * viewer —— 那是最坏的一种失败（工具拿到 undefined 却仍在校验通过的路径上跑）。
 * 闭包绑定没有跨进程 / 跨序列化的环节，也就没有这类漂移。
 */
export type AgentToolContext = {
  /** 必须是已登录的访问者；工具一律用它做归属收窄 */
  viewer: Viewer;
  /** 冗余一份 userId，便于日志与「ctx 与 run 是否错配」的自检 */
  userId: string;
  runId: string;
  conversationId: string | null;
  /** 当前执行中的智能体，写进 tool.call / tool.result 事件供前端归组 */
  agentKey: string;
  /** 领域服务集合：按结构性接口声明，单测可直接塞假实现 */
  services: AgentToolServices;
  /** run 级取消信号，来自 agent-runner 的 AbortController */
  signal: AbortSignal;
  /**
   * 工具调用落库回调，由 runner 绑到本次 run 的审计记录器。
   *
   * 放在 ctx 而不是图中间件里，是为了让它和 `tool.call` / `tool.result` 事件共用同一个出处：
   * 两边各写一份的结局就是「直播看得到工具轨迹、刷新后什么都没有」。
   * 可选：提案确认链路没有 run，不该写出一个悬空的 step。
   */
  onStep?: (step: AgentToolStepRecord) => void | Promise<void>;
};

/** 一次工具调用的可审计事实，与 `tool.result` 事件的字段一一对应 */
export type AgentToolStepRecord = {
  toolKey: ToolKey;
  args: unknown;
  result: unknown;
  /** 结构化展示载荷（已经契约校验）；null = 该工具未声明或不合契约被丢弃 */
  payload?: ToolResultPayload | null;
  ok: boolean;
  latencyMs: number;
};

/**
 * 一条待用户确认的写操作候选。
 *
 * 写工具在对话里**不直接执行**，而是交出这个结构给编排层：
 * 编排层把它写进 state 的 pendingProposals，propose 节点再落成提案记录，
 * 用户点了「批准执行」之后才由 proposal-executor 真正调用工具的 run。
 */
export type AgentProposalCandidate = {
  toolKey: string;
  args: unknown;
  /** 提案卡上给用户看的一句话摘要 */
  summary: string;
  /** 批准时可做的交互（选择 / 输入）；空 = 只能整条批 / 拒 */
  interaction?: ProposalInteraction | null;
  /** 同一次 run 里重复提议同一动作时复用同一条提案，不产生第二次待确认 */
  idempotencyKey: string;
};

/**
 * 工具能触达的领域服务。
 *
 * 刻意不 `import` Nest 的服务类：工具层只依赖它真正调用的那几个方法，
 * 这样新增一个工具只需要在这里加一行，而不是把整个模块的依赖树拖进来。
 */
export type AgentToolServices = {
  journal: {
    planning?(): Promise<import('../reviews/planning.js').PlanningContext>;
    getToday(viewer: Viewer): Promise<JournalTodayDto>;
    /** 某一天的历史记录（正文 + 待办） */
    getDay(day: string, viewer: Viewer): Promise<JournalDayDto>;
    /** 历史时间线（按天倒序分页），每条带当日待办 */
    getTimeline(query: JournalTimelineQuery, viewer: Viewer): Promise<JournalTimelineDto>;
    /** 固定待办模板清单 */
    listTodoTemplates(viewer: Viewer): Promise<DailyTodoTemplateDto[]>;
    /** 批量追加待办（追加语义：完全相同的未完成项自动跳过） */
    createTodos(input: CreateTodosInput, viewer: Viewer): Promise<CreateTodosResultDto>;
    /** 覆盖写入某天正文 */
    saveDay(day: string, input: SaveDayInput, viewer: Viewer): Promise<DailyEntryDto>;
    /** 更新待办（PATCH 语义，只写显式提供的字段） */
    updateTodo(id: string, input: UpdateTodoInput, viewer: Viewer): Promise<TodoItemDto>;
    /** 读单条待办：提案摘要把 id 解析成可读文本用，查不到返回 null（不抛 404） */
    getTodo(id: string, viewer: Viewer): Promise<TodoItemDto | null>;
    /** 删除待办 */
    deleteTodo(id: string, viewer: Viewer): Promise<void>;
    /** 打卡 / 取消打卡 */
    checkin(day: string, input: CheckinInput, viewer: Viewer): Promise<CheckinResultDto>;
    /** 把待办模板追加套用到某一天 */
    applyTodoTemplate(
      input: ApplyTodoTemplateInput,
      viewer: Viewer,
    ): Promise<ApplyTodoTemplateResultDto>;
  };
  posts: {
    /** 某一天自己的文章动态（生成每日日志的素材） */
    listActivity(
      viewer: Viewer,
      query: { day?: string; limit?: number },
    ): Promise<PostActivityDto>;
    /** 某一篇的正文片段（只限自己空间），深读用 */
    readContent(
      viewer: Viewer,
      ref: { postId?: string; spaceSlug?: string; slug?: string },
      window: { from?: number; maxChars?: number },
    ): Promise<PostContentDto>;
    /** 按标题 / 摘要关键词在自己空间里找文章 */
    search(
      viewer: Viewer,
      query: { q: string; spaceSlug?: string; limit?: number },
    ): Promise<PostSearchDto>;
    /** 列自己空间里的文章（空间首页 / 标签页提问的落地工具） */
    list(
      viewer: Viewer,
      query: { spaceSlug?: string; tag?: string; limit?: number },
    ): Promise<PostListDto>;
  };
  notes: {
    /** 某一天新增或编辑过的便笺（生成每日日志的素材） */
    listActivity(
      viewer: Viewer,
      query: { day?: string; limit?: number },
    ): Promise<NoteActivityDto>;
    /** 深读单张便笺全文（只限自己的，查不到 404） */
    read(viewer: Viewer, id: string): Promise<StickyNoteDto>;
  };
  series: {
    /** 读自己空间里某个系列的元信息与文章清单（按序号） */
    read(viewer: Viewer, ref: { spaceSlug: string; slug: string }): Promise<SeriesReadDto>;
  };
  knowledge: {
    /** 个人知识库语义检索（文章 / 每日记录 / 便笺），归属收窄在 SQL 内联完成 */
    search(viewer: Viewer, input: KnowledgeSearchInput): Promise<KnowledgeSearchDto>;
  };
};

/** run 还没拿到真实 id 时（如提案独立确认链路）用的占位，仅影响日志与事件归属 */
export const UNKNOWN_RUN_ID = 'unknown-run';

/** 组装 ctx 时统一在这里做最低限度的自检，避免下游各自 `!` 一堆 */
export function assertToolContext(ctx: AgentToolContext): void {
  if (!ctx.viewer.authenticated || !ctx.viewer.user) {
    throw new Error('工具上下文缺少已登录的 viewer');
  }
  if (ctx.viewer.user.id !== ctx.userId) {
    throw new Error('工具上下文的 userId 与 viewer 不一致');
  }
}
