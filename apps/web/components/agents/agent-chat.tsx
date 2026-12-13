"use client";

import * as React from "react";
import { ArrowUpIcon, LoaderIcon, SparklesIcon, SquareIcon } from "lucide-react";
import { toast } from "sonner";

import { AgentMessage } from "./agent-message";
import {
  applyEvent,
  historyToEntries,
  pendingAssistant,
  userEntry,
  withProposalStatus,
  type AssistantEntry,
  type ChatEntry,
} from "./chat-model";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  approveAgentProposal,
  cancelAgentRun,
  rejectAgentProposal,
  sendAgentChat,
} from "@/lib/api/agents";
import { toErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import type { AgentCatalogDto, AgentConversationDetailDto, AgentStreamEvent } from "@maple/shared";

/** 首屏建议问：都落在本期真实存在的能力上（只读 journal.getToday），不许诺做不到的事 */
const SUGGESTIONS = [
  "我今天记了什么？",
  "把今天的待办按时间给我排个顺序",
  "今天有打卡吗？",
];

export type AgentChatProps = {
  variant?: "page" | "compact";
  /** 服务端会话 id；换会话请由父级改 `key` 重挂载，而不是在这里做状态同步 */
  conversationId?: string | null;
  /** RSC 首屏取到的会话详情；没有就表示新会话 */
  detail?: AgentConversationDetailDto | null;
  /** 目录：用来补历史气泡的智能体标题，以及展示长度上限 */
  catalog?: AgentCatalogDto | null;
  /** 本轮服务端返回了新的 conversationId（首次提问自动建会话） */
  onConversationChange?: (conversationId: string) => void;
  /** 一轮跑完（成功 / 失败 / 取消都算），页面用来刷会话列表与用量 */
  onRunSettled?: () => void;
  /** 服务端判定不可用（多半是没配模型）时的说明，输入框照旧可用 */
  unavailableReason?: string | null;
  className?: string;
};

/**
 * 对话内核：唯一持有 SSE 连接与消息状态的组件。
 *
 * `/agents` 工作台与右下角浮层共用它 —— 两种容器只差尺寸与建议问，流式逻辑必须只有一份，
 * 否则以后改事件处理要改两处，迟早出现「页面能聊、浮层不能聊」。
 */
export function AgentChat({
  variant = "page",
  conversationId = null,
  detail = null,
  catalog = null,
  onConversationChange,
  onRunSettled,
  unavailableReason = null,
  className,
}: AgentChatProps) {
  const compact = variant === "compact";
  const maxMessageLength = catalog?.limits.maxMessageLength ?? 8_000;

  /**
   * 气泡标题按「这条 run 是谁跑的」来查，而不是拿目录里的第一个可用项。
   *
   * 子智能体（journal-keeper）接手后，直播流里有 agent.started 事件带着标题；
   * 历史回放没有这个事件，只能从 run.steps 里反推 agentKey 再回目录查 ——
   * 查不到时宁可显示通用称谓，也不要把子智能体的活儿标成「主智能体」。
   */
  const agentTitles = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const item of catalog?.items ?? []) map.set(item.key, item.title);
    return map;
  }, [catalog]);
  const fallbackAgentTitle = agentTitles.get("assistant");
  const titleFor = React.useCallback(
    (entry: ChatEntry): string | undefined => {
      if (entry.kind !== "assistant") return undefined;
      if (entry.agentKey) return agentTitles.get(entry.agentKey);
      return fallbackAgentTitle;
    },
    [agentTitles, fallbackAgentTitle],
  );

  const [entries, setEntries] = React.useState<ChatEntry[]>(() =>
    detail ? historyToEntries(detail.runs) : [],
  );
  const [draft, setDraft] = React.useState("");
  const [running, setRunning] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [proposalBusy, setProposalBusy] = React.useState<string | null>(null);

  // 事件回调里读到的一律是这两个 ref，不依赖闭包里的 state
  const entriesRef = React.useRef<ChatEntry[]>(entries);
  // 服务端首次提问才创建会话，本轮拿到的 id 要留给下一轮 —— 浮层没有 URL 可以写，
  // 工作台也不该为了「多一个 ref」被迫等 router 把 props 回流下来
  const conversationRef = React.useRef<string | null>(conversationId ?? null);
  const activeIdRef = React.useRef<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const frameRef = React.useRef<number | null>(null);
  const pendingRef = React.useRef<ChatEntry[] | null>(null);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const stickRef = React.useRef(true);

  React.useEffect(
    () => () => {
      // 卸载 = 断流：服务端把连接关闭视为「客户端中途离开」，run 落 cancelled，不会在后台继续烧 token
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      abortRef.current?.abort();
    },
    [],
  );

  /**
   * token 一帧一个事件，逐帧 setState 会让 MarkdownHooks 把半截正文重排几十次；
   * 这里按帧合并，非 token 事件（终止 / 工具结果）仍立即提交，避免看起来卡住。
   */
  const commit = React.useCallback((next: ChatEntry[], immediate: boolean) => {
    entriesRef.current = next;
    if (immediate) {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      pendingRef.current = null;
      setEntries(next);
      return;
    }
    pendingRef.current = next;
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        if (pendingRef.current) {
          setEntries(pendingRef.current);
          pendingRef.current = null;
        }
      });
    }
  }, []);

  const patchActive = React.useCallback(
    (updater: (entry: AssistantEntry) => AssistantEntry, immediate = false) => {
      const id = activeIdRef.current;
      if (!id) return;
      const index = entriesRef.current.findIndex((entry) => entry.id === id);
      if (index === -1) return;
      const next = [...entriesRef.current];
      next[index] = updater(next[index] as AssistantEntry);
      commit(next, immediate);
    },
    [commit],
  );

  // 用户在往上翻的时候不要强行把他拽回底部
  const onScroll = React.useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    stickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
  }, []);

  React.useEffect(() => {
    const node = scrollRef.current;
    if (!node || !stickRef.current) return;
    node.scrollTop = node.scrollHeight;
  }, [entries]);

  const send = React.useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || running) return;

      const assistant = pendingAssistant();
      activeIdRef.current = assistant.id;
      stickRef.current = true;
      commit([...entriesRef.current, userEntry(message), assistant], true);
      setDraft("");
      setRunning(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const onEvent = (event: AgentStreamEvent) => {
        if (event.type === "run.started" && event.conversationId) {
          conversationRef.current = event.conversationId;
          onConversationChange?.(event.conversationId);
        }
        patchActive((entry) => applyEvent(entry, event), event.type !== "token");
      };

      try {
        await sendAgentChat(
          { message, ...(conversationRef.current ? { conversationId: conversationRef.current } : {}) },
          onEvent,
          controller.signal,
        );
      } catch (error) {
        if (controller.signal.aborted) {
          patchActive((entry) => (entry.state === "running" ? { ...entry, state: "cancelled" } : entry), true);
        } else {
          const reason = toErrorMessage(error, "智能体暂时不可用，请稍后再试");
          patchActive((entry) => ({ ...entry, state: "failed", failure: reason }), true);
          toast.error(reason);
        }
      } finally {
        abortRef.current = null;
        activeIdRef.current = null;
        setRunning(false);
        onRunSettled?.();
      }
    },
    [commit, onConversationChange, onRunSettled, patchActive, running],
  );

  const stop = React.useCallback(async () => {
    const id = activeIdRef.current;
    const runId = id
      ? ((entriesRef.current.find((entry) => entry.id === id) as AssistantEntry | undefined)?.runId ?? null)
      : null;
    setCancelling(true);
    try {
      // 先让服务端落库取消，再断本地的流：反了的话连接关闭会先被服务端记成「客户端中途关闭」
      if (runId) await cancelAgentRun(runId);
    } catch (error) {
      toast.error(toErrorMessage(error, "停止失败"));
    }
    patchActive((entry) => (entry.state === "running" ? { ...entry, state: "cancelled" } : entry), true);
    abortRef.current?.abort();
    setCancelling(false);
  }, [patchActive]);

  const decideProposal = React.useCallback(
    async (proposalId: string, action: "approve" | "reject") => {
      setProposalBusy(proposalId);
      try {
        const proposal =
          action === "approve"
            ? await approveAgentProposal(proposalId)
            : await rejectAgentProposal(proposalId);
        // 提案可能属于历史气泡而不是本轮，所以按 id 找条目而不是用 activeId
        const next = entriesRef.current.map((entry) =>
          entry.kind === "assistant" && entry.proposals.some((item) => item.id === proposalId)
            ? withProposalStatus(entry, proposalId, proposal.status)
            : entry,
        );
        commit(next, true);
        toast.success(action === "approve" ? "已批准，正在执行" : "已拒绝这条提案");
      } catch (error) {
        toast.error(toErrorMessage(error, "提案处理失败"));
      } finally {
        setProposalBusy(null);
      }
    },
    [commit],
  );

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void send(draft);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(draft);
    }
  };

  // 运行中只锁发送通道，输入框留着：用户可以边看回答边打下一句
  const suggestionsDisabled = running;

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={cn("min-h-0 flex-1 overflow-y-auto", compact ? "px-3 py-3" : "px-1 py-2")}
      >
        {entries.length === 0 ? (
          <EmptyChat compact={compact} onPick={(text) => void send(text)} disabled={suggestionsDisabled} />
        ) : (
          <ul className={cn("flex flex-col", compact ? "gap-4" : "gap-6")}>
            {entries.map((entry) => (
              <AgentMessage
                key={entry.id}
                entry={entry}
                compact={compact}
                agentTitle={titleFor(entry)}
                cancelling={cancelling}
                onCancel={() => void stop()}
                onProposalDecision={(id, action) => void decideProposal(id, action)}
                proposalBusy={proposalBusy}
              />
            ))}
          </ul>
        )}
      </div>

      <form
        onSubmit={onSubmit}
        className={cn(
          "flex flex-col gap-2 border-t border-border/60",
          compact ? "px-3 py-2.5" : "px-1 pt-3 pb-1",
        )}
      >
        {unavailableReason && (
          <p className="text-xs text-muted-foreground">{unavailableReason}</p>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            value={draft}
            rows={1}
            maxLength={maxMessageLength}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="问点什么，Enter 发送 / Shift + Enter 换行"
            aria-label="给智能体的消息"
            className={cn(
              "max-h-56 min-h-11 flex-1 resize-none field-sizing-content text-sm",
              compact && "min-h-10 text-[0.85rem]",
            )}
          />
          {running ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => void stop()}
              disabled={cancelling}
              aria-label="停止这一轮"
              title="停止这一轮"
            >
              {cancelling ? (
                <LoaderIcon className="size-4 animate-spin" aria-hidden />
              ) : (
                <SquareIcon className="size-4" aria-hidden />
              )}
            </Button>
          ) : (
            <Button type="submit" size="icon" disabled={!draft.trim()} aria-label="发送">
              <ArrowUpIcon className="size-4" aria-hidden />
            </Button>
          )}
        </div>
        <p className="text-[0.65rem] text-muted-foreground">
          智能体只能读你自己的内容，回答由模型生成，重要信息请回原文核对。
        </p>
      </form>
    </div>
  );
}

/** 空会话：给三条真实可答的建议，比一句「开始对话吧」更容易第一步 */
function EmptyChat({
  compact,
  onPick,
  disabled,
}: {
  compact: boolean;
  onPick: (text: string) => void;
  disabled: boolean;
}) {
  return (
    <div className={cn("flex flex-col items-start gap-3 text-sm text-muted-foreground", compact ? "py-2" : "py-6")}>
      <span className="inline-flex items-center gap-2">
        <SparklesIcon className="size-4 text-primary" aria-hidden />
        从一个问题开始
      </span>
      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((text) => (
          <Button
            key={text}
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            className="rounded-full text-xs"
            onClick={() => onPick(text)}
          >
            {text}
          </Button>
        ))}
      </div>
    </div>
  );
}
