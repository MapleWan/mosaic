"use client";

import * as React from "react";
import { ArrowDownIcon, ArrowUpIcon, LoaderIcon, SquareIcon, SparklesIcon } from "lucide-react";

import { AgentMessage } from "./agent-message";
import { agentSessions } from "./agent-session-store";
import { historyToEntries, type ChatEntry } from "./chat-model";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type {
  AgentCatalogDto,
  AgentConversationDetailDto,
  AgentToolItemDto,
} from "@maple/shared";

/** 首屏建议问：都落在本期真实存在的能力上（只读 journal.getToday），不许诺做不到的事 */
const SUGGESTIONS = [
  "我今天记了什么？",
  "把今天的待办按时间给我排个顺序",
  "今天有打卡吗？",
];

/** 输入长度提示的触发线：留出余量，别等到了上限才开始告诉用户 */
const LENGTH_HINT_RATIO = 0.85;

export type AgentChatProps = {
  variant?: "page" | "compact";
  /**
   * 会话流仓库里的键：`conv:<id>` 或宿主的草稿键。
   *
   * 连接与消息状态都在仓库里，组件只是订阅者 —— 换会话 / 收起浮层只是卸载视图，
   * 不会 abort 正在跑的那一轮（并行对话靠的就是这条边界）。
   */
  sessionKey: string;
  /** 历史回放：只在会话第一次挂载时用来铺底，后台跑过的会话不会被它覆盖 */
  detail?: AgentConversationDetailDto | null;
  /** 目录：用来补历史气泡的智能体标题，以及展示长度上限 */
  catalog?: AgentCatalogDto | null;
  /** 本轮使用的模型配置；null = 跟随服务端默认模型 */
  modelConfigId?: string | null;
  /** 本轮服务端返回了新的 conversationId（首次提问自动建会话） */
  onConversationChange?: (conversationId: string) => void;
  /** 一轮跑完（成功 / 失败 / 取消都算），页面用来刷会话列表与用量 */
  onRunSettled?: () => void;
  /** 服务端判定不可用（多半是没配模型）时的说明，输入框照旧可用 */
  unavailableReason?: string | null;
  className?: string;
};

/**
 * 对话视图：只负责渲染与输入，流式连接与消息状态由 `agent-session-store` 持有。
 *
 * `/agents` 工作台与右下角浮层共用它 —— 两种容器只差尺寸与建议问，流式逻辑必须只有一份，
 * 否则以后改事件处理要改两处，迟早出现「页面能聊、浮层不能聊」。
 */
export function AgentChat({
  variant = "page",
  sessionKey,
  detail = null,
  catalog = null,
  modelConfigId = null,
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

  // 历史铺底：幂等、只铺一次；放渲染期是为了首帧直接有内容，不闪一下空会话
  React.useMemo(() => {
    agentSessions.ensure(sessionKey, () => (detail ? historyToEntries(detail.runs) : []));
  }, [sessionKey, detail]);

  const subscribe = React.useCallback(
    (listener: () => void) => agentSessions.subscribe(sessionKey, listener),
    [sessionKey],
  );
  const readSnapshot = React.useCallback(
    () => agentSessions.getSnapshot(sessionKey),
    [sessionKey],
  );
  const { entries, running, cancelling, proposalBusy } = React.useSyncExternalStore(
    subscribe,
    readSnapshot,
    readSnapshot,
  );

  const [draft, setDraft] = React.useState("");
  /** 往上翻历史时给一个「回到最新」入口；不是常驻按钮，只在用户真的翻走时出现 */
  const [showJump, setShowJump] = React.useState(false);

  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  /** 内容容器：观察它的高度变化，内容一长高就把视图拉回底部 */
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const stickRef = React.useRef(true);
  /**
   * 挂载时已有的条目不做入场动画：
   * 刷新 / 切回会话时整列重播淡入，看起来像页面在抖，也会打断阅读位置。
   */
  const seenIdsRef = React.useRef<Set<string> | null>(null);
  if (seenIdsRef.current === null) {
    seenIdsRef.current = new Set(entries.map((entry) => entry.id));
  }
  React.useEffect(() => {
    const seen = seenIdsRef.current;
    if (!seen) return;
    for (const entry of entries) seen.add(entry.id);
  }, [entries]);

  // 用户在往上翻的时候不要强行把他拽回底部
  const onScroll = React.useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const stuck = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
    stickRef.current = stuck;
    setShowJump((prev) => {
      const next = !stuck && node.scrollHeight > node.clientHeight + 160;
      return prev === next ? prev : next;
    });
  }, []);

  // 挂载即回到底部：切换会话、或从后台流切回来时，用户要先看到最新一条
  React.useEffect(() => {
    stickRef.current = true;
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
    // 首帧布局完内容还会再长一截，补一次
    const frame = requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  React.useEffect(() => {
    const node = scrollRef.current;
    if (!node || !stickRef.current) return;
    const frame = requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [entries]);

  /**
   * 跟随滚动：流式 token 只改已有气泡的高度，列表长度不变，光靠 entries 的 effect
   * 会漏掉「内容长高但没新增条目」的情况；代码块高亮、图片解码、字体回流更要晚好几拍。
   * 用 ResizeObserver 盯内容容器本身：只要它在长高、且用户本来就在底部，就补一次滚到底。
   *
   * 用户往上翻（stickRef=false）时一次都不动，避免「想看历史却被不停拽回去」。
   */
  React.useEffect(() => {
    const root = scrollRef.current;
    const content = contentRef.current;
    if (!root || !content) return;
    const follow = () => {
      if (!stickRef.current) return;
      root.scrollTop = root.scrollHeight;
    };
    const observer = new ResizeObserver(follow);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const jumpToBottom = React.useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    stickRef.current = true;
    setShowJump(false);
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, []);

  const send = React.useCallback(
    (text: string) => {
      const message = text.trim();
      if (!message || running) return;
      setDraft("");
      stickRef.current = true;
      setShowJump(false);
      void agentSessions.send(sessionKey, message, {
        modelConfigId,
        onConversationChange,
        onRunSettled,
      });
    },
    [running, sessionKey, modelConfigId, onConversationChange, onRunSettled],
  );

  const stop = React.useCallback(() => {
    void agentSessions.stop(sessionKey);
  }, [sessionKey]);

  const decideProposal = React.useCallback(
    (proposalId: string, action: "approve" | "reject") => {
      void agentSessions.decideProposal(sessionKey, proposalId, action);
    },
    [sessionKey],
  );

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    send(draft);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(draft);
    }
  };

  // 运行中只锁发送通道，输入框留着：用户可以边看回答边打下一句
  const lengthHint = draft.length > maxMessageLength * LENGTH_HINT_RATIO;

  return (
    <div className={cn("relative flex min-h-0 flex-col", className)}>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto",
          compact ? "px-3 py-3" : "px-4 py-4 sm:px-6",
        )}
      >
        <div ref={contentRef}>
          {entries.length === 0 ? (
            <EmptyChat
              compact={compact}
              tools={catalog?.tools ?? []}
              onPick={(text) => send(text)}
              disabled={running}
            />
          ) : (
            <ul className={cn("mx-auto flex w-full flex-col", compact ? "gap-4" : "max-w-4xl gap-6")}>
              {entries.map((entry) => (
                <AgentMessage
                  key={entry.id}
                  entry={entry}
                  compact={compact}
                  animateIn={!seenIdsRef.current?.has(entry.id)}
                  agentTitle={titleFor(entry)}
                  cancelling={cancelling}
                  onCancel={stop}
                  onProposalDecision={decideProposal}
                  proposalBusy={proposalBusy}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      {showJump && (
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          onClick={jumpToBottom}
          aria-label="回到最新"
          title="回到最新"
          className={cn(
            "absolute right-4 z-10 rounded-full bg-card/90 shadow-md backdrop-blur-md",
            "animate-in fade-in-0 slide-in-from-bottom-2 duration-[var(--motion-quick)] ease-[var(--ease-maple)]",
            compact ? "bottom-[7.5rem]" : "bottom-[8.5rem]",
          )}
        >
          <ArrowDownIcon className="size-3.5" aria-hidden />
        </Button>
      )}

      <form
        onSubmit={onSubmit}
        className={cn("flex flex-col gap-1.5", compact ? "px-3 pt-1 pb-3" : "px-4 pt-2 pb-4 sm:px-6")}
      >
        {unavailableReason && (
          <p className="rounded-[var(--radius-md)] border border-destructive/25 bg-destructive/5 px-2.5 py-1.5 text-[0.7rem] leading-relaxed text-destructive">
            {unavailableReason}
          </p>
        )}

        {/* 输入区整体是一块「纸面」：聚焦反馈在容器上，textarea 自己不画框 */}
        <div
          className={cn(
            "mx-auto flex w-full flex-col rounded-[calc(var(--radius-lg)+0.25rem)] border border-border/70 bg-card/70 shadow-[0_1px_0_0_rgba(0,0,0,0.02)]",
            "transition-[border-color,box-shadow] duration-[var(--motion-standard)] ease-[var(--ease-maple)]",
            "focus-within:border-primary/40 focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_12%,transparent)]",
            compact ? "max-w-none" : "max-w-4xl",
          )}
        >
          <Textarea
            value={draft}
            rows={1}
            maxLength={maxMessageLength}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="问点什么…"
            aria-label="给智能体的消息"
            className={cn(
              "max-h-56 min-h-11 resize-none border-0 bg-transparent px-3.5 pt-2.5 pb-1 shadow-none field-sizing-content",
              "text-sm focus-visible:ring-0 dark:bg-transparent",
              compact && "min-h-10 text-[0.85rem]",
            )}
          />
          <div className="flex items-center justify-between gap-2 px-2 pt-0.5 pb-1.5">
            <span className="truncate pl-1.5 text-[0.65rem] text-muted-foreground">
              {compact ? "Enter 发送" : "Enter 发送 · Shift + Enter 换行"}
            </span>
            <span className="flex items-center gap-2">
              {lengthHint && (
                <span className="font-mono text-[0.65rem] text-muted-foreground">
                  {draft.length}/{maxMessageLength}
                </span>
              )}
              {running ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={stop}
                  disabled={cancelling}
                  aria-label="停止这一轮"
                  title="停止这一轮"
                  className="rounded-full"
                >
                  {cancelling ? (
                    <LoaderIcon className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <SquareIcon className="size-3.5" aria-hidden />
                  )}
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon-sm"
                  disabled={!draft.trim()}
                  aria-label="发送"
                  title="发送"
                  className="rounded-full"
                >
                  <ArrowUpIcon className="size-3.5" aria-hidden />
                </Button>
              )}
            </span>
          </div>
        </div>

        {!compact && (
          <p className="mx-auto w-full max-w-3xl text-center text-[0.65rem] text-muted-foreground">
            回答由模型生成，重要信息请回原文核对。
          </p>
        )}
      </form>
    </div>
  );
}

/** 空会话：给三条真实可答的建议，比一句「开始对话吧」更容易第一步 */
function EmptyChat({
  compact,
  tools,
  onPick,
  disabled,
}: {
  compact: boolean;
  tools: AgentToolItemDto[];
  onPick: (text: string) => void;
  disabled: boolean;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col items-center text-center text-sm text-muted-foreground",
        compact ? "gap-3 py-3" : "max-w-xl gap-4 pt-10 pb-6 sm:pt-16",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "grid place-items-center rounded-full bg-primary/10 text-primary",
          compact ? "size-8" : "size-11",
        )}
      >
        <SparklesIcon className={compact ? "size-4" : "size-5"} />
      </span>
      <div className="flex flex-col gap-1">
        <p className={cn("font-medium text-foreground", compact ? "text-sm" : "text-base")}>
          {compact ? "从一个问题开始" : "今天想查点什么？"}
        </p>
        <p className="text-xs leading-relaxed">
          {compact ? "只读你自己的内容，随手问一句。" : "主智能体会读你自己的每日记录与笔记，回答边生成边流出。"}
        </p>
      </div>

      <div className={cn("flex flex-wrap justify-center gap-2", compact ? "gap-1.5" : "mt-1")}>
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

      {!compact && tools.length > 0 && (
        <div className="mt-2 flex flex-col items-center gap-1.5">
          <p className="text-[0.65rem] tracking-wide text-muted-foreground/80 uppercase">能读到的内容</p>
          <div className="flex flex-wrap justify-center gap-1.5">
            {tools.slice(0, 6).map((tool) => (
              <span
                key={tool.key}
                title={tool.description}
                className="rounded-full border border-border/60 bg-card/60 px-2 py-0.5 text-[0.65rem] text-muted-foreground"
              >
                {tool.title}
              </span>
            ))}
            {tools.length > 6 && (
              <span className="rounded-full border border-dashed border-border/60 px-2 py-0.5 text-[0.65rem] text-muted-foreground">
                还有 {tools.length - 6} 项
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
