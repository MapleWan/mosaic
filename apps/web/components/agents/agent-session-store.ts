"use client";

import * as React from "react";
import { toast } from "sonner";

import {
  approveAgentProposal,
  cancelAgentRun,
  rejectAgentProposal,
  sendAgentChat,
  settleAgentProposals,
} from "@/lib/api/agents";
import { toErrorMessage } from "@/lib/api/client";
import {
  applyEvent,
  applySettleEvent,
  pendingAssistant,
  userEntry,
  withProposalUpdate,
  type AssistantEntry,
  type ChatEntry,
} from "./chat-model";
import type { AgentMention, AgentPageContext, AgentStreamEvent } from "@maple/shared";
import type { DraftImage } from "@/lib/agent-image";

/**
 * 会话流仓库：SSE 连接与消息状态归它所有，组件只是订阅者。
 *
 * 为什么不能把连接留在组件里：切换会话 = 换一个视图，如果连接跟着组件卸载就被 abort，
 * 「A 还在回答，点开 B」必然把 A 掐断。把 run 的生命周期上提到模块级仓库后——
 * - 卸载视图不 abort，只有显式「停止」或页面整体关闭才断流；
 * - 每个会话一份独立状态（entries / running / 提案），A、B 可以同时跑；
 * - 回到 A 时直接用仓库里的实时内容，不依赖重新拉历史（历史接口也照旧会在切换时回放）。
 *
 * key 约定：
 * - `conv:<id>`：真实会话，页面与浮层共用同一份（浮层里问的，页面打开能看到同一份流）；
 * - `page:draft:<n>` / `launcher:draft:<n>`：尚未落库的新会话，按宿主 + 轮次隔离，
 *   避免「新会话」误接到上一条草稿上。
 */
export type AgentSessionSnapshot = {
  entries: ChatEntry[];
  running: boolean;
  cancelling: boolean;
  proposalBusy: string | null;
  conversationId: string | null;
};

const EMPTY_SNAPSHOT: AgentSessionSnapshot = {
  entries: [],
  running: false,
  cancelling: false,
  proposalBusy: null,
  conversationId: null,
};

const EMPTY_RUNNING: readonly string[] = [];

/** 后台空闲会话的上限：切来切去不该让每个会话的历史一直挂在内存里 */
const MAX_IDLE_SESSIONS = 6;

export type AgentSendOptions = {
  /** null / 省略 = 服务端默认模型 */
  modelConfigId?: string | null;
  /** 本轮附带的图片（已压缩）；发完即丢弃，气泡里留一份 data URL 预览 */
  images?: DraftImage[];
  /** 「就当前页面提问」：发送那一刻生效的页面标识；省略 = 普通提问 */
  pageContext?: AgentPageContext | null;
  /** 消息里 @ 显式点名的内容（≤ 5）；发完即清，下一轮重新 @ */
  mentions?: AgentMention[];
  /** 首次提问服务端才建会话：这里把 id 交回宿主写 URL / 存 localStorage */
  onConversationChange?: (conversationId: string) => void;
  /** 一轮真正结束（成功 / 失败 / 取消）后通知宿主刷新列表与用量 */
  onRunSettled?: () => void;
};

type Session = {
  key: string;
  conversationId: string | null;
  entries: ChatEntry[];
  /** 历史是否已铺过：后台跑过的会话再次挂载时不能被 RSC 的旧历史覆盖 */
  seeded: boolean;
  running: boolean;
  cancelling: boolean;
  proposalBusy: string | null;
  snapshot: AgentSessionSnapshot;
  listeners: Set<() => void>;
  abort: AbortController | null;
  frame: number | null;
  pending: ChatEntry[] | null;
  activeId: string | null;
  touchedAt: number;
};

function conversationIdOf(key: string): string | null {
  return key.startsWith("conv:") ? key.slice(5) : null;
}

class AgentSessionStore {
  private sessions = new Map<string, Session>();
  private globalListeners = new Set<() => void>();
  private runningIds: readonly string[] = EMPTY_RUNNING;

  /** 取（或建）一个会话；`conv:<id>` 会把 id 记进会话，后续发送自动延续 */
  private session(key: string): Session {
    const existing = this.sessions.get(key);
    if (existing) return existing;
    const session: Session = {
      key,
      conversationId: conversationIdOf(key),
      entries: [],
      seeded: false,
      running: false,
      cancelling: false,
      proposalBusy: null,
      snapshot: EMPTY_SNAPSHOT,
      listeners: new Set(),
      abort: null,
      frame: null,
      pending: null,
      activeId: null,
      touchedAt: Date.now(),
    };
    this.sessions.set(key, session);
    return session;
  }

  has(key: string): boolean {
    return this.sessions.has(key);
  }

  subscribe(key: string, listener: () => void): () => void {
    const session = this.session(key);
    session.listeners.add(listener);
    return () => {
      session.listeners.delete(listener);
      if (session.listeners.size === 0) this.trimIdle();
    };
  }

  getSnapshot(key: string): AgentSessionSnapshot {
    return this.sessions.get(key)?.snapshot ?? EMPTY_SNAPSHOT;
  }

  /**
   * 用历史铺底，只铺一次。
   *
   * 允许在渲染期调用（幂等、不通知）：晚一步在 effect 里铺会让首帧闪一下空会话；
   * 而不通知是安全的 —— 调用方紧接着就会自己读到同一份快照。
   */
  ensure(key: string, entries: () => ChatEntry[]): void {
    const session = this.session(key);
    if (session.seeded) return;
    session.seeded = true;
    session.entries = entries();
    this.sync(session, false);
  }

  /** 侧栏用的「哪些会话正在生成」；与视图无关，所以走全局订阅 */
  subscribeRunning(listener: () => void): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  getRunningIds(): readonly string[] {
    return this.runningIds;
  }

  async send(key: string, text: string, options: AgentSendOptions = {}): Promise<void> {
    const session = this.session(key);
    const message = text.trim();
    const images = options.images ?? [];
    // 可以只发图不说话；两样都空就没东西可问
    if ((!message && images.length === 0) || session.running) return;

    const assistant = pendingAssistant();
    session.activeId = assistant.id;
    session.running = true;
    this.commit(session, [...session.entries, userEntry(message, images), assistant], true);
    this.syncRunning();

    const controller = new AbortController();
    session.abort = controller;

    const onEvent = (event: AgentStreamEvent) => {
      if (event.type === "run.started" && event.conversationId) {
        this.attachConversation(session, event.conversationId, options.onConversationChange);
      }
      this.patchActive(session, (entry) => applyEvent(entry, event), event.type !== "token");
    };

    try {
      await sendAgentChat(
        {
          message,
          ...(images.length > 0
            ? {
                attachments: images.map((image) => ({
                  dataUrl: image.dataUrl,
                  ...(image.name ? { name: image.name } : {}),
                })),
              }
            : {}),
          ...(session.conversationId ? { conversationId: session.conversationId } : {}),
          ...(options.modelConfigId ? { modelConfigId: options.modelConfigId } : {}),
          ...(options.pageContext ? { pageContext: options.pageContext } : {}),
          ...(options.mentions?.length ? { mentions: options.mentions } : {}),
        },
        onEvent,
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) {
        this.patchActive(
          session,
          (entry) => (entry.state === "running" ? { ...entry, state: "cancelled" } : entry),
          true,
        );
      } else {
        const reason = toErrorMessage(error, "智能体暂时不可用，请稍后再试");
        this.patchActive(session, (entry) => ({ ...entry, state: "failed", failure: reason }), true);
        toast.error(reason);
      }
    } finally {
      session.abort = null;
      session.activeId = null;
      session.running = false;
      this.commit(session, session.entries, true);
      this.syncRunning();
      options.onRunSettled?.();
      this.trimIdle();
    }
  }

  async stop(key: string): Promise<void> {
    const session = this.sessions.get(key);
    if (!session) return;
    const activeId = session.activeId;
    const runId = activeId
      ? ((session.entries.find((entry) => entry.id === activeId) as AssistantEntry | undefined)?.runId ??
        null)
      : null;

    session.cancelling = true;
    this.sync(session);
    try {
      // 先让服务端落库取消，再断本地的流：反了的话连接关闭会先被服务端记成「客户端中途关闭」
      if (runId) await cancelAgentRun(runId);
    } catch (error) {
      toast.error(toErrorMessage(error, "停止失败"));
    }
    this.patchActive(
      session,
      (entry) => (entry.state === "running" ? { ...entry, state: "cancelled" } : entry),
      true,
    );
    session.abort?.abort();
    session.cancelling = false;
    this.sync(session);
  }

  /**
   * 忘掉一条会话：掐断它还在跑的流，并把它的消息与缓存从内存里清掉。
   *
   * 会话被删掉后，那条流再写下去就是写进虚空 —— 服务端已经没有这条会话了。
   * 这里 abort 的是本地连接，服务端会把它记成一次「客户端中途关闭」。
   */
  removeConversation(conversationId: string): void {
    const targets = new Set<Session>();
    for (const session of this.sessions.values()) {
      if (session.conversationId === conversationId) targets.add(session);
    }
    if (targets.size === 0) return;

    for (const session of targets) {
      session.abort?.abort();
      session.entries = [];
      session.running = false;
      session.activeId = null;
      session.proposalBusy = null;
      // 先同步再删 key：订阅者要从快照里看到「这条会话空了」
      this.sync(session);
    }
    for (const [key, session] of [...this.sessions.entries()]) {
      if (targets.has(session)) this.sessions.delete(key);
    }
    this.syncRunning();
  }

  async decideProposal(
    key: string,
    proposalId: string,
    action: "approve" | "reject",
    resolution?: { selected?: string[]; value?: string },
  ): Promise<void> {
    const session = this.session(key);
    /**
     * 双击 / 页面与浮层同时点：第一次请求还没回来，第二次直接丢弃。
     *
     * 这个锁是同步赋值的，不需要等 React 重渲染把按钮置灰；丢了它，
     * 后一个请求会拿到服务端的「提案已经是 applied 状态」而报错。
     */
    if (session.proposalBusy) return;
    session.proposalBusy = proposalId;
    this.sync(session);
    try {
      const proposal =
        action === "approve"
          ? await approveAgentProposal(proposalId, resolution)
          : await rejectAgentProposal(proposalId);
      // 提案可能属于历史气泡而不是本轮，所以按 id 找条目；
      // 状态、失败原因与执行结果一起同步，卡片上的「已写入」才有实际内容可回看
      const anchor = session.entries.find(
        (entry): entry is AssistantEntry =>
          entry.kind === "assistant" && entry.proposals.some((item) => item.id === proposalId),
      );
      const next: ChatEntry[] = session.entries.map((entry) =>
        entry === anchor ? withProposalUpdate(entry, proposal) : entry,
      );
      this.commit(session, next, true);

      // 执行结果不再拼成时间线提示条：批到会话里没有 pending 时，服务端会把
      // 决策简报回喂给模型，总结续写在提案所在的原气泡里（settleAfterDecision）。
      if (proposal.status === "failed") {
        toast.error(proposal.errorMessage ?? "提案执行失败");
      }
      void this.settleAfterDecision(session, anchor?.id ?? null);
    } catch (error) {
      toast.error(toErrorMessage(error, "提案处理失败"));
    } finally {
      session.proposalBusy = null;
      this.sync(session);
    }
  }

  /**
   * 决策定论后让模型补一句执行总结：续写在提案所在的原气泡里，不另开回答框。
   *
   * 总结是同一轮的延续：另起气泡会多一个智能体抬头和一行统计，看起来像
   * 用户又问了什么。历史回放侧（historyToEntries）对 internal run 做同样的合并。
   * 服务端判定无需总结（还有 pending / 都回喂过）时回 204，一个事件都不到，
   * 原气泡自然原样不动。总结失败不弹错不标红：提案卡已经写了最终状态。
   */
  private async settleAfterDecision(session: Session, anchorId: string | null): Promise<void> {
    const conversationId = session.conversationId;
    if (!conversationId || session.running || session.abort || !anchorId) return;

    session.activeId = anchorId;
    session.running = true;
    // 先把原气泡标成「总结中」：开流到第一个 token 之间有模型延迟，
    // 没有这个信号的话提案卡下方什么都不出现，用户不知道点没点上
    this.patchActive(session, (entry) => ({ ...entry, settling: true }), true);
    this.syncRunning();

    const controller = new AbortController();
    session.abort = controller;
    const onEvent = (event: AgentStreamEvent) => {
      this.patchActive(session, (entry) => applySettleEvent(entry, event), event.type !== "token");
    };

    try {
      await settleAgentProposals(conversationId, onEvent, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        this.patchActive(
          session,
          (entry) => ({
            ...entry,
            failure: entry.failure ?? toErrorMessage(error, "总结没跟上"),
          }),
          true,
        );
      }
    } finally {
      // 204（无需总结）与开流前失败都走这里：一个事件没到时 applySettleEvent
      // 清不掉标记，必须在收尾处兜底，否则 loading 占位会永远挂着
      this.patchActive(session, (entry) => (entry.settling ? { ...entry, settling: false } : entry), true);
      session.abort = null;
      session.activeId = null;
      session.running = false;
      this.sync(session);
      this.syncRunning();
    }
  }

  /** 首次提问拿到会话 id：同一条流同时挂到 `conv:<id>` 上，页面/浮层都能接着看 */
  private attachConversation(
    session: Session,
    conversationId: string,
    notify?: (id: string) => void,
  ): void {
    if (session.conversationId === conversationId) return;
    session.conversationId = conversationId;
    const aliasKey = `conv:${conversationId}`;
    const alias = this.sessions.get(aliasKey);
    if (!alias || alias === session) this.sessions.set(aliasKey, session);
    this.sync(session);
    this.syncRunning();
    notify?.(conversationId);
  }

  /**
   * token 一帧一个事件，逐帧 setState 会让 MarkdownHooks 把半截正文重排几十次；
   * 这里按帧合并，非 token 事件（终止 / 工具结果）仍立即提交，避免看起来卡住。
   */
  private commit(session: Session, next: ChatEntry[], immediate: boolean): void {
    session.entries = next;
    if (immediate) {
      if (session.frame !== null) {
        cancelAnimationFrame(session.frame);
        session.frame = null;
      }
      session.pending = null;
      this.sync(session);
      return;
    }
    session.pending = next;
    if (session.frame === null) {
      session.frame = requestAnimationFrame(() => {
        session.frame = null;
        if (session.pending) {
          session.entries = session.pending;
          session.pending = null;
          this.sync(session);
        }
      });
    }
  }

  private patchActive(
    session: Session,
    updater: (entry: AssistantEntry) => AssistantEntry,
    immediate: boolean,
  ): void {
    const id = session.activeId;
    if (!id) return;
    const index = session.entries.findIndex((entry) => entry.id === id);
    if (index === -1) return;
    const next = [...session.entries];
    next[index] = updater(next[index] as AssistantEntry);
    this.commit(session, next, immediate);
  }

  private sync(session: Session, notify = true): void {
    session.snapshot = {
      entries: session.entries,
      running: session.running,
      cancelling: session.cancelling,
      proposalBusy: session.proposalBusy,
      conversationId: session.conversationId,
    };
    session.touchedAt = Date.now();
    if (!notify) return;
    for (const listener of [...session.listeners]) listener();
  }

  private syncRunning(): void {
    const next = new Set<string>();
    for (const session of new Set(this.sessions.values())) {
      if (session.running && session.conversationId) next.add(session.conversationId);
    }
    const same =
      next.size === this.runningIds.length && this.runningIds.every((id) => next.has(id));
    if (same) return;
    this.runningIds = next.size === 0 ? EMPTY_RUNNING : [...next];
    for (const listener of [...this.globalListeners]) listener();
  }

  /** 只回收「没在跑、也没人订阅」的空闲会话，且保留最近若干个 */
  private trimIdle(): void {
    const idle = [...new Set(this.sessions.values())]
      .filter((session) => !session.running && session.listeners.size === 0)
      .sort((left, right) => right.touchedAt - left.touchedAt);
    for (const session of idle.slice(MAX_IDLE_SESSIONS)) {
      for (const [key, value] of this.sessions) {
        if (value === session) this.sessions.delete(key);
      }
    }
  }
}

export const agentSessions = new AgentSessionStore();

/** 侧栏「生成中」指示：订阅全局运行集合，与具体视图解耦 */
export function useAgentRunningIds(): readonly string[] {
  return React.useSyncExternalStore(
    (listener) => agentSessions.subscribeRunning(listener),
    () => agentSessions.getRunningIds(),
    () => EMPTY_RUNNING,
  );
}
