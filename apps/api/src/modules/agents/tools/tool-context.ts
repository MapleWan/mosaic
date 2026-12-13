import type { JournalTodayDto, ToolKey, Viewer } from '@maple/shared';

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
  ok: boolean;
  latencyMs: number;
};

/**
 * 工具能触达的领域服务。
 *
 * 刻意不 `import` Nest 的服务类：工具层只依赖它真正调用的那几个方法，
 * 这样新增一个工具只需要在这里加一行，而不是把整个模块的依赖树拖进来。
 */
export type AgentToolServices = {
  journal: {
    getToday(viewer: Viewer): Promise<JournalTodayDto>;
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
