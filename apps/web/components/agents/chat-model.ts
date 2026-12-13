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
} from "@maple/shared";
import type { DraftImage } from "@/lib/agent-image";

/** 一次工具调用的轨迹；`ok === null` 表示只有 call、结果还没回（直播中） */
export type ToolTraceItem = {
  callId: string;
  toolKey: string;
  argsPreview: string;
  resultPreview: string;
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
};

export type AssistantRunState = "running" | "done" | "failed" | "cancelled" | "truncated";

/**
 * 一条系统提示：目前只用于「审批之后的结果」。
 *
 * 不当成助手气泡渲染：这不是模型说的话，标上智能体头像会让用户以为回答是模型
 * 在审批后又追加的。居中一条细提示，既把它留在时间线末尾，又不冒充对话。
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
      text: string;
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
    text: "",
    state: "running",
    failure: null,
    tools: [],
    proposals: [],
    artifacts: [],
    usage: null,
  };
}

/** 把 `GET /agents/conversations/:id` 的 runs 还原成时间线 */
export function historyToEntries(runs: AgentRunWithStepsDto[]): ChatEntry[] {
  const entries: ChatEntry[] = [];
  for (const run of runs) {
    // 只发图不说话的那一轮 inputPreview 是空串，但图还得画出来
    if (run.inputPreview || run.attachments.length > 0) {
      entries.push({
        kind: "user",
        id: `${run.id}-u`,
        text: run.inputPreview,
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
      text: run.answer,
      state:
        run.status === "cancelled"
          ? "cancelled"
          : run.status === "failed"
            ? "failed"
            : run.usage.truncated
              ? "truncated"
              : "done",
      failure: run.status === "failed" ? (run.errorMessage ?? "这次运行失败了") : run.errorMessage,
      tools: run.steps
        .filter((step) => step.kind === "tool")
        .map((step) => ({
          callId: step.id,
          toolKey: step.toolKey ?? "unknown",
          argsPreview: step.argsPreview ?? "",
          resultPreview: step.resultPreview ?? "",
          ok: step.ok,
          latencyMs: step.latencyMs,
        })),
      proposals: run.proposals.map(toProposalItem),
      artifacts: [],
      usage: run.usage,
    });

    // 已经处理过的提案：回放时把结果补在时间线上，刷新后仍能看到「最后到底写没写进去」。
    // id 用提案 id 派生：与 store 追加的那条一致，重复处理时是替换而不是再叠一条。
    for (const proposal of run.proposals) {
      const notice = proposalOutcomeNotice(toProposalItem(proposal), `notice:${proposal.id}`);
      if (notice) entries.push(notice);
    }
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
  };
}

/**
 * 把提案的最终状态翻成一条结果提示。pending / approved 返回 null（还没定论）。
 *
 * 文案只陈述「做了什么」而不重复模型说过的话：审批前用户已经看过摘要，
 * 这里要回答的是「到底生效了没」。
 */
export function proposalOutcomeNotice(
  proposal: Pick<ProposalItem, "summary" | "status" | "errorMessage" | "appliedResult">,
  id = nextLocalId("n"),
): NoticeEntry | null {
  switch (proposal.status) {
    case "applied":
      return {
        kind: "notice",
        id,
        tone: "success",
        text: `已执行：${proposal.summary}${describeAppliedResult(proposal.appliedResult)}`,
      };
    case "failed":
      return {
        kind: "notice",
        id,
        tone: "error",
        text: `执行失败：${proposal.errorMessage ?? "工具返回了错误，没有写入任何内容"}`,
      };
    case "rejected":
      return {
        kind: "notice",
        id,
        tone: "muted",
        text: `已拒绝：${proposal.summary}${proposal.errorMessage ? `（${proposal.errorMessage}）` : ""}，没有修改任何内容`,
      };
    case "expired":
      return {
        kind: "notice",
        id,
        tone: "muted",
        text: `提案已过期：${proposal.summary}`,
      };
    default:
      return null;
  }
}

/** 执行结果的一句话补充：先取可读文本，再看计数类字段，猜不出来就只报摘要 */
const RESULT_TEXT_KEYS = ["message", "summary", "text", "title"] as const;
/** 计数字段 → 中文量词：journal 工具的回包是 { added, skipped } 这类结构 */
const RESULT_COUNTERS: ReadonlyArray<readonly [string, string]> = [
  ["added", "新增"],
  ["created", "新增"],
  ["updated", "更新"],
  ["deleted", "删除"],
  ["skipped", "跳过"],
  ["count", "共"],
  ["total", "共"],
];

function describeAppliedResult(result: unknown): string {
  if (result === null || result === undefined) return "";
  if (typeof result === "string") {
    return result.trim() ? `（${truncate(result.trim())}）` : "";
  }
  if (typeof result === "number" || typeof result === "boolean") {
    return `（${String(result)}）`;
  }
  if (Array.isArray(result)) {
    return result.length > 0 ? `（共 ${result.length} 项）` : "";
  }
  if (typeof result !== "object") return "";

  const record = result as Record<string, unknown>;
  for (const key of RESULT_TEXT_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return `（${truncate(value.trim())}）`;
  }

  const counters: string[] = [];
  for (const [key, label] of RESULT_COUNTERS) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      counters.push(`${label} ${value} 条`);
    }
  }
  if (counters.length > 0) return `（${counters.join("，")}）`;

  if (Array.isArray(record.items)) return `（共 ${record.items.length} 项）`;
  return "";
}

function truncate(text: string, max = 80): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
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
          },
        ],
      };
    case "run.finished":
      return {
        ...entry,
        usage: event.usage,
        state: event.truncated ? "truncated" : event.status === "cancelled" ? "cancelled" : event.status === "failed" ? "failed" : "done",
      };
    case "run.failed":
      return { ...entry, state: entry.state === "cancelled" ? "cancelled" : "failed", failure: event.message };
    default:
      return entry;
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
