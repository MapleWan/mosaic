/**
 * 智能体的浏览器端接口。
 *
 * 读侧的首屏（catalog / 会话列表首屏 / 会话详情 / 用量）按本仓库惯例在 RSC 页面里直接 `apiGet`，
 * 这里放浏览器必须自己做的事：开流、停流、批准提案、拒绝提案，
 * 以及搜索 / 滚动加载会话与浮层恢复上次会话时的按需读取。
 *
 * `sendAgentChat` 不能用 `EventSource`：那是 GET 且不能带 body 与自定义头，
 * 而我们的端点是 POST + CSRF 头 + AbortController，只能用 `fetch` + `ReadableStream`
 * 自己解析 SSE 帧。
 */
import {
  AGENT_SSE_HEARTBEAT,
  AgentStreamEventSchema,
  type AgentChatInput,
  type AgentCatalogDto,
  type AgentConversationDetailDto,
  type AgentConversationListDto,
  type AgentConversationModelDto,
  type AgentConversationTitleDto,
  type AgentProposalDto,
  type AgentRunDto,
  type AgentStreamEvent,
  type MentionSuggestDto,
} from "@maple/shared";

import { ApiClientError, api, apiPath, csrfHeadersSync, ensureCsrfToken } from "./client";

/** 服务端开跑前的失败（401 / 403 / 404 / 429 / 503）都是普通 JSON，不是流内事件 */
async function toError(response: Response): Promise<ApiClientError> {
  let message = `请求失败（${response.status}）`;
  let code = "UNKNOWN";
  let details: unknown;
  try {
    const data = (await response.json()) as { code?: string; message?: string; details?: unknown };
    if (typeof data.message === "string") message = data.message;
    if (typeof data.code === "string") code = data.code;
    details = data.details;
  } catch {
    // 反代返回 HTML 时保持默认文案
  }
  return new ApiClientError(response.status, code as ApiClientError["code"], message, details);
}

/**
 * 发一轮对话并逐帧回调事件。
 *
 * resolve 的时机是「服务端关闭了流」，不代表成功——终止态由 `run.finished` /
 * `run.failed` 事件表达；只有 HTTP 层失败（含开跑前的 503 无模型）才 reject。
 * 客户端主动 `signal.abort()` 会 reject 一个 `AbortError`，调用方自己吞掉即可。
 */
export async function sendAgentChat(
  input: AgentChatInput,
  onEvent: (event: AgentStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  // 首次进页可能还没有 CSRF 双提交 Cookie，先确保它存在再开流
  await ensureCsrfToken();

  const response = await fetch(apiPath("/agents/chat"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
      ...csrfHeadersSync(),
    },
    body: JSON.stringify(input),
    credentials: "same-origin",
    signal,
  });

  if (!response.ok) throw await toError(response);

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    throw new ApiClientError(502, "UNKNOWN", "智能体的响应格式不对，请稍后重试");
  }
  if (!response.body) {
    throw new ApiClientError(502, "UNKNOWN", "浏览器没有拿到智能体的响应流");
  }

  await readSseStream(response.body, onEvent);
}

/**
 * 提案全部定论后让模型补一句执行总结。
 *
 * 服务端决定要不要真的开跑：还有 pending、或决策都已回喂过，就回 204（返回 false），
 * 前端不需要为「无事可做」铺气泡。开流后的失败（429 / 503）照常抛错，调用方吞掉即可：
 * 总结是锦上添花，提案卡本身已经写了最终状态。
 */
export async function settleAgentProposals(
  conversationId: string,
  onEvent: (event: AgentStreamEvent) => void,
  signal: AbortSignal,
): Promise<boolean> {
  await ensureCsrfToken();

  const response = await fetch(apiPath(`/agents/conversations/${encodeURIComponent(conversationId)}/proposals/settle`), {
    method: "POST",
    headers: { accept: "text/event-stream", ...csrfHeadersSync() },
    credentials: "same-origin",
    signal,
  });

  if (response.status === 204) return false;
  if (!response.ok) throw await toError(response);

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    throw new ApiClientError(502, "UNKNOWN", "智能体的响应格式不对，请稍后重试");
  }

  await readSseStream(response.body, onEvent);
  return true;
}

/** 消费一条 SSE 响应流：帧之间以空行分隔，末尾可能只剩半帧 */
async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: AgentStreamEvent) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  // 帧之间以空行分隔；末尾可能只剩半帧，交给下一次 read 补全
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // 帧之间以空行分隔，可能是 \n\n 也可能是 \r\n\r\n：按匹配到的原文长度推进，
    // 写死 2 会把 \r 留在下一帧开头。末尾只剩半帧那么留给下一次 read 补全。
    for (;;) {
      const match = FRAME_SEPARATOR.exec(buffer);
      if (!match) break;
      const frame = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      emitFrame(frame, onEvent);
    }
  }

  const tail = buffer.trim();
  if (tail) emitFrame(tail, onEvent);
}

/** SSE 帧分隔符：空行 */
const FRAME_SEPARATOR = /\r?\n\r?\n/;

/** 解析一帧 SSE：只关心 `event:` 与 `data:`，`id:` 目前仅用于排障 */
function emitFrame(frame: string, onEvent: (event: AgentStreamEvent) => void): void {
  const dataLines: string[] = [];
  let event = "";
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith(":")) continue; // 注释行（某些代理的保活）
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }

  // 心跳不是 AgentStreamEvent 的一员，服务端只是拿它撑住中间层不掐连接
  if (!dataLines.length || event === AGENT_SSE_HEARTBEAT) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(dataLines.join("\n"));
  } catch {
    return;
  }

  // 契约之外的事件（服务端先上线的新类型）静默忽略，别让一次升级把聊天页打挂
  const result = AgentStreamEventSchema.safeParse(parsed);
  if (result.success) onEvent(result.data);
}

/**
 * 会话列表（侧栏 / 历史弹窗）：服务端搜索 + 游标分页。
 *
 * 首页仍由 RSC 直接取，这里只在「搜索」「滚动加载」「浮层打开」时补拉，
 * 免得侧栏为了一个输入框把整页变成客户端数据层。
 */
export async function listAgentConversations(
  params: { q?: string; cursor?: string | null; limit?: number } = {},
): Promise<AgentConversationListDto> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.cursor) search.set("cursor", params.cursor);
  if (params.limit) search.set("limit", String(params.limit));
  const suffix = search.toString();
  return api.get<AgentConversationListDto>(`/agents/conversations${suffix ? `?${suffix}` : ""}`);
}

/** 单条会话回放：浮层恢复上次会话时按需拉取 */
export async function getAgentConversation(conversationId: string): Promise<AgentConversationDetailDto> {
  return api.get<AgentConversationDetailDto>(`/agents/conversations/${encodeURIComponent(conversationId)}`);
}

/**
 * 记住这条会话用哪个模型（会话级模型记忆）。
 *
 * modelConfigId 必传：null = 改回跟随默认模型。不传字段是「不改」，
 * 两者语义不同，前端不能靠省略表达“清除”。
 */
export async function updateAgentConversationModel(
  conversationId: string,
  modelConfigId: string | null,
): Promise<AgentConversationModelDto> {
  return api.patch<AgentConversationModelDto>(
    `/agents/conversations/${encodeURIComponent(conversationId)}/model`,
    { modelConfigId },
  );
}

/**
 * 改会话标题。
 *
 * 标题只影响显示，不影响会话内容与模型选择；留空就是「未命名会话」。
 */
export async function updateAgentConversationTitle(
  conversationId: string,
  title: string,
): Promise<AgentConversationTitleDto> {
  return api.patch<AgentConversationTitleDto>(
    `/agents/conversations/${encodeURIComponent(conversationId)}/title`,
    { title },
  );
}

/** 删掉一条会话（连同里面的对话内容）；服务端 204 无正文 */
export async function deleteAgentConversation(conversationId: string): Promise<void> {
  await api.delete(`/agents/conversations/${encodeURIComponent(conversationId)}`);
}

/** 能力清单：浮层自己取一份，历史气泡才能显示智能体标题与长度上限 */
export async function getAgentCatalog(): Promise<AgentCatalogDto> {
  return api.get<AgentCatalogDto>("/agents/catalog");
}

/** @ 引用的候选（文章 / 日志 / 今日待办）；空关键词回最近的内容 */
export async function suggestAgentMentions(q: string): Promise<MentionSuggestDto> {
  return api.get<MentionSuggestDto>(
    `/agents/mention-suggest?q=${encodeURIComponent(q.slice(0, 100))}`,
  );
}

/** 停止一条正在跑的 run；服务端幂等，已结束的只回当前状态 */
export async function cancelAgentRun(runId: string): Promise<AgentRunDto> {
  return api.post<AgentRunDto>(`/agents/runs/${encodeURIComponent(runId)}/cancel`, {});
}

export async function approveAgentProposal(
  id: string,
  resolution?: { selected?: string[]; value?: string },
): Promise<AgentProposalDto> {
  return api.post<AgentProposalDto>(`/agents/proposals/${encodeURIComponent(id)}/approve`, {
    ...(resolution ? { resolution } : {}),
  });
}

export async function rejectAgentProposal(id: string, note?: string): Promise<AgentProposalDto> {
  return api.post<AgentProposalDto>(`/agents/proposals/${encodeURIComponent(id)}/reject`, {
    ...(note ? { note } : {}),
  });
}
