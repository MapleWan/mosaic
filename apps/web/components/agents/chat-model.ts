/**
 * 对话流的视图模型与事件归约。
 *
 * 单独成文件的理由：SSE 事件 → 气泡状态这套映射是聊天页真正容易写错的部分
 * （乱序的 tool.result、预算触顶、取消文案），把它做成纯函数后 agent-chat.tsx
 * 只管连接生命周期与渲染，两侧都能读。
 *
 * 历史回放与直播走同一个 `ChatEntry` 形状：刷新前后看到的必须是同一条时间线。
 */
import type { AgentProposalDto, AgentRunUsage, AgentStreamEvent, AgentRunWithStepsDto } from "@maple/shared";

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
};

export type AssistantRunState = "running" | "done" | "failed" | "cancelled" | "truncated";

export type ChatEntry =
  | {
      kind: "user";
      id: string;
      text: string;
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
    };

export type UserEntry = Extract<ChatEntry, { kind: "user" }>;
export type AssistantEntry = Extract<ChatEntry, { kind: "assistant" }>;

let seq = 0;
/** 本地条目 id：与服务端 cuid 不撞，仅用于 React key 与事件归位 */
export function nextLocalId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export function userEntry(text: string): UserEntry {
  return { kind: "user", id: nextLocalId("u"), text };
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
    if (run.inputPreview) {
      entries.push({ kind: "user", id: `${run.id}-u`, text: run.inputPreview });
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

/** 提案决策后同步视图模型里的状态 */
export function withProposalStatus(entry: AssistantEntry, id: string, status: ProposalItem["status"]): AssistantEntry {
  return {
    ...entry,
    proposals: entry.proposals.map((item) => (item.id === id ? { ...item, status } : item)),
  };
}
