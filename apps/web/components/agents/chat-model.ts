/**
 * 对话流的视图模型与事件归约。
 *
 * 单独成文件的理由：SSE 事件 → 气泡状态这套映射是聊天页真正容易写错的部分
 * （乱序的 tool.result、预算触顶、取消文案），把它做成纯函数后 agent-chat.tsx
 * 只管连接生命周期与渲染，两侧都能读。
 *
 * 历史回放与直播走同一个 `ChatEntry` 形状：刷新前后看到的必须是同一条时间线。
 */
import type {
  AgentAttachmentDto,
  AgentProposalDto,
  AgentRunUsage,
  AgentStreamEvent,
  AgentRunWithStepsDto,
  ProposalInteraction,
  ToolResultPayload,
} from "@maple/shared";
import type { DraftImage } from "@/lib/agent-image";

/** 一次工具调用的轨迹；`ok === null` 表示只有 call、结果还没回（直播中） */
export type ToolTraceItem = {
  callId: string;
  toolKey: string;
  argsPreview: string;
  resultPreview: string;
  /**
   * 结构化展示载荷（引用卡等）：直播取 tool.result 事件，回放取 step.payload，
   * 两边同源同形 —— 不解析 resultPreview，那是截断的审计文本。
   */
  payload: ToolResultPayload | null;
  ok: boolean | null;
  latencyMs: number | null;
  error?: string;
};

/** 提案的渲染态：待确认的写操作，args 是「即将写入的内容」 */
export type ProposalItem = {
  id: string;
  toolKey: string;
  summary: string;
  status: AgentProposalDto["status"];
  expiresAt: string | null;
  errorMessage: string | null;
  /**
   * 工具入参（即将写入的内容）。
   *
   * 用户是在卡片上做「批不批」的决定的，只给一句摘要他没法判断该不该批，
   * 所以这里带上实际要写的内容；展示时按 toolKey 渲染，长文本由展示层截断。
   */
  args: unknown;
  /** 执行结果（applied 后由服务端回填）；卡片与结果提示都从这里取 */
  appliedResult: unknown;
  /** 批准时可做的交互（选择 / 输入）；null = 只能整条批 / 拒 */
  interaction: ProposalInteraction | null;
};

export type AssistantRunState = "running" | "done" | "failed" | "cancelled" | "truncated";

/**
 * 一条系统提示：居中细条，冒充不了对话也丢不掉。
 *
 * 提案的执行结果不再走这里 —— 改成回喂给模型生成一句总结（settle run），
 * 时间线里看到的是助手自己的话；这个通道留给后续真正需要系统口吻的提示。
 */
export type NoticeEntry = {
  kind: "notice";
  id: string;
  text: string;
  tone: "success" | "error" | "muted";
};

export type ChatEntry =
  | {
      kind: "user";
      id: string;
      text: string;
      /** 提问时间：直播取发送瞬间，回放取 run.startedAt；气泡上展示到秒 */
      createdAt: string | null;
      /**
       * 提问附带的图片。
       *
       * 直播中用压缩后的 data URL 直接预览，服务端落库后在历史回放里换成图片库的
       * thumbUrl —— 两边形状相同，渲染层不必分情况。
       */
      attachments: AgentAttachmentDto[];
    }
  | {
      kind: "assistant";
      id: string;
      runId: string | null;
      agentKey: string | null;
      agentTitle: string | null;
      /**
       * 气泡上展示的时间：开跑时是开始时间，run.finished / run.failed 收尾时
       * 换成结束时刻 —— 用户关心的是「这句回答几点答完的」。
       */
      createdAt: string | null;
      text: string;
      /**
       * 决策回喂（settle）续写的总结。
       *
       * 单独成段而不是拼进 text：text 渲染在提案卡**上面**，而审批后的总结在时间上
       * 发生在用户点了批准之后，应该落在提案卡下面，否则读起来像「先总结后审批」。
       */
      settleText: string;
      /**
       * 决策回喂（settle）是否在跑：只在直播期间为 true，由 store 置位 / 清除。
       *
       * 原气泡的 state 早已收尾，总结轮不该把它改回 running（见 applySettleEvent），
       * 但渲染层需要另一个信号在提案卡下方画出 loading 占位，否则用户点完批准
       * 到第一个 token 之间什么都不出现，看起来像没生效。
       */
      settling: boolean;
      state: AssistantRunState;
      /** run.failed 面向用户的那句话，直接画在气泡里，不再另开错误区 */
      failure: string | null;
      tools: ToolTraceItem[];
      proposals: ProposalItem[];
      /** 子智能体回传的产物摘要；本期 direct 路径不产生 */
      artifacts: string[];
      usage: AgentRunUsage | null;
    }
  | NoticeEntry;

export type UserEntry = Extract<ChatEntry, { kind: "user" }>;
export type AssistantEntry = Extract<ChatEntry, { kind: "assistant" }>;

/** 提问气泡在 DOM 上的锚点：右侧定位条靠它把视图拽到对应那一轮 */
export function turnAnchorId(entryId: string): string {
  return `agent-turn-${entryId}`;
}

/** 定位条里的一轮提问：够认出「我问过这句」就行，不必带整段原文 */
export type ChatTurn = {
  id: string;
  /** 第几轮（从 1 开始，直接给用户看） */
  index: number;
  /** 压成一行、截断后的摘要 */
  preview: string;
  imageCount: number;
};

/** 摘要长度：面板里两行足够认人，长提问没必要把几千字塞进 DOM */
const TURN_PREVIEW_LIMIT = 120;

/** 按时间线取出每一轮的提问（只关心用户问了什么，回答与提示不算一轮） */
export function collectTurns(entries: ChatEntry[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const entry of entries) {
    if (entry.kind !== "user") continue;
    const text = entry.text.replace(/\s+/g, " ").trim();
    turns.push({
      id: entry.id,
      index: turns.length + 1,
      preview:
        text.length > TURN_PREVIEW_LIMIT ? `${text.slice(0, TURN_PREVIEW_LIMIT)}…` : text,
      imageCount: entry.attachments.length,
    });
  }
  return turns;
}

let seq = 0;
/** 本地条目 id：与服务端 cuid 不撞，仅用于 React key 与事件归位 */
export function nextLocalId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export function userEntry(text: string, images: DraftImage[] = []): UserEntry {
  return {
    kind: "user",
    id: nextLocalId("u"),
    text,
    createdAt: new Date().toISOString(),
    attachments: images.map((image, index) => ({
      // 本地暂用序号当 id：这一份只用于气泡 key，真 id 在服务端写完才回来
      id: `draft-${index}`,
      url: image.dataUrl,
      thumbUrl: image.dataUrl,
      width: image.width,
      height: image.height,
    })),
  };
}

export function pendingAssistant(): AssistantEntry {
  return {
    kind: "assistant",
    id: nextLocalId("a"),
    runId: null,
    agentKey: null,
    agentTitle: null,
    createdAt: new Date().toISOString(),
    text: "",
    settleText: "",
    settling: false,
    state: "running",
    failure: null,
    tools: [],
    proposals: [],
    artifacts: [],
    usage: null,
  };
}

/**
 * 决策回喂（settle）产生的 internal run：服务端把 inputPreview 存成空串，
 * 回放时不该有用户气泡，回答也不该另起一条助手气泡 —— 它是上一轮的续篇。
 *
 * 不会误判「只发图不说话」的那轮：那种 run attachments 非空。
 */
function isDecisionRun(run: AgentRunWithStepsDto): boolean {
  return !run.inputPreview && run.attachments.length === 0;
}

/** 两段回答拼成同一气泡时的分段 */
function joinAnswer(prev: string, next: string): string {
  return prev.trim() ? `${prev}\n\n${next}` : next;
}

/** 总结轮的量并进原气泡的统计行（步数 / tokens / 墙钟都是累加口径） */
export function accumulateUsage(a: AgentRunUsage | null, b: AgentRunUsage): AgentRunUsage {
  if (!a) return b;
  return {
    steps: a.steps + b.steps,
    tokensIn: a.tokensIn + b.tokensIn,
    tokensOut: a.tokensOut + b.tokensOut,
    wallClockMs: a.wallClockMs + b.wallClockMs,
    truncated: a.truncated || b.truncated,
    stopReason: b.stopReason ?? a.stopReason,
  };
}

function runToolTraces(run: AgentRunWithStepsDto): ToolTraceItem[] {
  return run.steps
    .filter((step) => step.kind === "tool")
    .map((step) => ({
      callId: step.id,
      toolKey: step.toolKey ?? "unknown",
      argsPreview: step.argsPreview ?? "",
      resultPreview: step.resultPreview ?? "",
      payload: step.payload ?? null,
      ok: step.ok,
      latencyMs: step.latencyMs,
    }));
}

/** 把总结 run 拼进它续写的那条助气息泡（历史回放侧，与 applySettleEvent 同口径） */
function mergeDecisionRun(prev: AssistantEntry, run: AgentRunWithStepsDto): AssistantEntry {
  return {
    ...prev,
    runId: run.id,
    // 总结轮收尾后，展示时间跟着推到总结结束那一刻
    createdAt: run.finishedAt ?? prev.createdAt,
    text: prev.text,
    settleText: run.answer ? joinAnswer(prev.settleText, run.answer) : prev.settleText,
    // 总结轮自己失败不该把原回答标红，只在气泡尾部补一句
    failure:
      prev.failure ?? (run.status === "failed" ? (run.errorMessage ?? "总结没跟上") : null),
    tools: [...prev.tools, ...runToolTraces(run)],
    proposals: [...prev.proposals, ...run.proposals.map(toProposalItem)],
    usage: accumulateUsage(prev.usage, run.usage),
  };
}

/** 把 `GET /agents/conversations/:id` 的 runs 还原成时间线 */
export function historyToEntries(runs: AgentRunWithStepsDto[]): ChatEntry[] {
  const entries: ChatEntry[] = [];
  for (const run of runs) {
    const last = entries[entries.length - 1];
    if (isDecisionRun(run) && last?.kind === "assistant") {
      entries[entries.length - 1] = mergeDecisionRun(last, run);
      continue;
    }
    // 只发图不说话的那一轮 inputPreview 是空串，但图还得画出来
    if (run.inputPreview || run.attachments.length > 0) {
      entries.push({
        kind: "user",
        id: `${run.id}-u`,
        text: run.inputPreview,
        createdAt: run.startedAt,
        attachments: run.attachments,
      });
    }
    entries.push({
      kind: "assistant",
      id: `${run.id}-a`,
      runId: run.id,
      // 历史里没有 agent.started 事件，标题由调用方按目录补；留空则气泡不显示来源。
      // 取 handoff 那一步的 agentKey：supervisor 自己的 model 步也在 steps 里，
      // 直接取第一条会得到「supervisor」，而不是真正干活的智能体。
      agentKey:
        run.steps.find((step) => step.kind === "handoff")?.agentKey ??
        run.steps.find((step) => step.agentKey !== "supervisor")?.agentKey ??
        null,
      agentTitle: null,
      createdAt: run.finishedAt ?? run.startedAt,
      text: run.answer,
      settleText: "",
      settling: false,
      state:
        run.status === "cancelled"
          ? "cancelled"
          : run.status === "failed"
            ? "failed"
            : run.usage.truncated
              ? "truncated"
              : "done",
      failure: run.status === "failed" ? (run.errorMessage ?? "这次运行失败了") : run.errorMessage,
      tools: runToolTraces(run),
      proposals: run.proposals.map(toProposalItem),
      artifacts: [],
      usage: run.usage,
    });
  }
  return entries;
}

function toProposalItem(proposal: AgentProposalDto): ProposalItem {
  return {
    id: proposal.id,
    toolKey: proposal.toolKey,
    summary: proposal.summary,
    status: proposal.status,
    expiresAt: proposal.expiresAt,
    errorMessage: proposal.errorMessage,
    args: proposal.args,
    appliedResult: proposal.appliedResult,
    interaction: proposal.interaction ?? null,
  };
}

/**
 * 把一个流内事件折叠进当前助气息泡。
 *
 * 只处理「属于本轮次」的事件：一次请求只有一条约流，runId 之外的历史条目不在这里改。
 * 返回新对象（不可变更新），React 才认得出要重渲染。
 */
export function applyEvent(entry: AssistantEntry, event: AgentStreamEvent): AssistantEntry {
  switch (event.type) {
    case "run.started":
      // 会话 id 不进视图模型：新会话的 id 由调用方从这个事件里取出去写进 URL
      return { ...entry, runId: event.runId };
    case "agent.started":
      return { ...entry, agentTitle: event.title, agentKey: event.agentKey };
    case "token":
      return { ...entry, text: entry.text + event.text };
    case "tool.call":
      return {
        ...entry,
        tools: [
          ...entry.tools,
          {
            callId: event.callId,
            toolKey: event.toolKey,
            argsPreview: event.argsPreview,
            resultPreview: "",
            payload: null,
            ok: null,
            latencyMs: null,
          },
        ],
      };
    case "tool.result": {
      const index = entry.tools.findIndex((tool) => tool.callId === event.callId);
      const item: ToolTraceItem = {
        callId: event.callId,
        toolKey: event.toolKey,
        argsPreview: entry.tools[index]?.argsPreview ?? "",
        resultPreview: event.resultPreview,
        payload: event.payload ?? null,
        ok: event.ok,
        latencyMs: event.latencyMs,
        ...(event.error ? { error: event.error } : {}),
      };
      // 找不到 callId 也要显示结果：工具事件与 call 之间的顺序没有强保证
      const tools = [...entry.tools];
      if (index === -1) tools.push(item);
      else tools[index] = item;
      return { ...entry, tools };
    }
    case "artifact":
      return { ...entry, artifacts: [...entry.artifacts, event.summary] };
    case "proposal.created":
      return {
        ...entry,
        proposals: [
          ...entry.proposals,
          {
            id: event.proposalId,
            toolKey: event.toolKey,
            summary: event.summary,
            status: "pending",
            expiresAt: event.expiresAt,
            errorMessage: null,
            args: event.args ?? null,
            appliedResult: null,
            interaction: event.interaction ?? null,
          },
        ],
      };
    case "run.finished":
      return {
        ...entry,
        // 收尾时刻把展示时间换成结束时间：直播与回放（finishedAt）同一口径
        createdAt: new Date().toISOString(),
        usage: event.usage,
        state: event.truncated ? "truncated" : event.status === "cancelled" ? "cancelled" : event.status === "failed" ? "failed" : "done",
      };
    case "run.failed":
      return {
        ...entry,
        createdAt: new Date().toISOString(),
        state: entry.state === "cancelled" ? "cancelled" : "failed",
        failure: event.message,
      };
    default:
      return entry;
  }
}

/**
 * 把 settle（决策回喂总结）流折叠进提案所在的原气泡。
 *
 * 与 applyEvent 的差异都来自「这是同一轮的续篇」：
 * - token 前插分段，而不是新气泡从空串写起；
 * - agent.started 不覆盖来源标题——原气泡挂哪个智能体就一直是哪个；
 * - run.finished 只累加用量，不动 state——原气泡早已收尾，总结轮的
 *   成败都不该把整条回答改写成运行中 / 失败的样子；
 * - run.failed 只补一句 failure，不标红整条。
 */
export function applySettleEvent(entry: AssistantEntry, event: AgentStreamEvent): AssistantEntry {
  switch (event.type) {
    case "run.started":
      // runId 换成总结轮的，停止按钮在总结期间取消的是这一轮
      return { ...entry, runId: event.runId };
    case "agent.started":
      return entry;
    case "token":
      // 总结续写进 settleText，渲染在提案卡之后（见 AgentMessage）
      return { ...entry, settleText: entry.settleText + event.text };
    case "run.finished":
      return {
        ...entry,
        settling: false,
        createdAt: new Date().toISOString(),
        usage: accumulateUsage(entry.usage, event.usage),
      };
    case "run.failed":
      return {
        ...entry,
        settling: false,
        createdAt: new Date().toISOString(),
        failure: entry.failure ?? event.message,
      };
    default:
      return applyEvent(entry, event);
  }
}

/** 提案决策后同步视图模型里的一条：状态、失败原因与执行结果一起更新 */
export function withProposalUpdate(
  entry: AssistantEntry,
  proposal: AgentProposalDto,
): AssistantEntry {
  return {
    ...entry,
    proposals: entry.proposals.map((item) =>
      item.id === proposal.id
        ? {
            ...item,
            status: proposal.status,
            errorMessage: proposal.errorMessage,
            appliedResult: proposal.appliedResult,
          }
        : item,
    ),
  };
}
