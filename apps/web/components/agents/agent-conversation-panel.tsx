"use client";

import * as React from "react";
import {
  CircleSlashIcon,
  LoaderIcon,
  PlusIcon,
  SearchIcon,
  SearchXIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AgentConversationActions,
  AgentTitleInput,
  useConversationTitleEditor,
} from "./agent-conversation-actions";
import { agentSessions, useAgentRunningIds } from "./agent-session-store";
import { listAgentConversations } from "@/lib/api/agents";
import { toErrorMessage } from "@/lib/api/client";
import { formatDate, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AgentConversationListDto, AgentConversationSummaryDto } from "@maple/shared";

/**
 * 会话面板：`/agents` 左侧栏、移动端抽屉、浮层「历史会话」弹窗共用同一份实现。
 *
 * 三处只有「宿主容器」不同（card / popover），行为必须一致：搜索、日期分组、
 * 滚动加载各写一遍，迟早出现「页面能搜、浮层搜不到」。所以差异全部收进 props，
 * 面板自己不关心被塞进了哪个容器。
 */

const PAGE_SIZE = 20;
/** 搜索防抖：连续敲字期间不打扰服务端 */
const SEARCH_DEBOUNCE_MS = 250;

const STATUS_LABEL: Record<string, { text: string; dot: string }> = {
  failed: { text: "失败", dot: "bg-destructive" },
  running: { text: "进行中", dot: "bg-primary" },
  queued: { text: "排队中", dot: "bg-primary/70" },
  awaiting_confirm: { text: "待确认", dot: "bg-primary" },
  cancelled: { text: "已停止", dot: "bg-muted-foreground/60" },
};

/** Asia/Shanghai 的「日」序号：与展示时区同一口径，避免跨时区把今天算成昨天 */
function dayNumber(iso: string): number | null {
  const key = formatDate(iso, "yyyy-MM-dd", "");
  if (!key) return null;
  const value = Date.parse(`${key}T00:00:00Z`);
  return Number.isNaN(value) ? null : value;
}

/** 日期分组：最近两天单独点名，再往近的按周/月粗分 —— 比「3 天前」更好扫 */
function groupLabel(iso: string, today: number): string {
  const day = dayNumber(iso);
  if (day === null) return "更早";
  const diff = Math.round((today - day) / 86_400_000);
  if (diff <= 0) return "今天";
  if (diff === 1) return "昨天";
  if (diff < 7) return "近 7 天";
  if (diff < 30) return "近 30 天";
  return formatDate(iso, "yyyy年M月", "更早");
}

function groupConversations(items: AgentConversationSummaryDto[]) {
  const today = dayNumber(new Date().toISOString()) ?? 0;
  const groups: { label: string; items: AgentConversationSummaryDto[] }[] = [];
  for (const item of items) {
    const label = groupLabel(item.updatedAt, today);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

export type AgentConversationPanelProps = {
  /** RSC 首屏数据；null = 挂载时由面板自己拉第一页（浮层 / 弹窗场景） */
  initial?: AgentConversationListDto | null;
  /** 当前会话；null 表示停在「新会话」 */
  activeId: string | null;
  /** null = 新建会话 */
  onSelect: (id: string | null) => void;
  autoFocusSearch?: boolean;
  /** sticky 分组标题的底色跟着宿主走：侧栏是 card，弹窗是 popover */
  surface?: "card" | "popover";
  className?: string;
};

export function AgentConversationPanel({
  initial = null,
  activeId,
  onSelect,
  autoFocusSearch = false,
  surface = "card",
  className,
}: AgentConversationPanelProps) {
  const [items, setItems] = React.useState<AgentConversationSummaryDto[]>(initial?.items ?? []);
  const [total, setTotal] = React.useState(initial?.total ?? 0);
  const [nextCursor, setNextCursor] = React.useState<string | null>(initial?.nextCursor ?? null);
  const [query, setQuery] = React.useState("");
  const [debouncedQuery, setDebouncedQuery] = React.useState("");
  const [loading, setLoading] = React.useState(!initial);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);
  /** 请求序号：晚到的旧响应不许覆盖新结果（搜索时连续敲字很容易撞） */
  const requestRef = React.useRef(0);
  /** 正在生成的会话（含后台并行跑的那些）：切走之后这里依然会亮着 */
  const runningIds = useAgentRunningIds();

  // 清空立即生效，有内容才防抖 —— 否则点了清空还要等 250ms 才回到全量列表
  React.useEffect(() => {
    const keyword = query.trim();
    if (!keyword) {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(keyword), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // 第一页：关键词变化（搜索）或 initial 变化（RSC 刷新）时重取。
  // 无关键词且手里有 RSC 数据时直接铺上去，不多打一次请求。
  React.useEffect(() => {
    const seq = ++requestRef.current;
    if (!debouncedQuery && initial) {
      setItems(initial.items);
      setTotal(initial.total);
      setNextCursor(initial.nextCursor);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    listAgentConversations({ q: debouncedQuery || undefined, limit: PAGE_SIZE })
      .then((data) => {
        if (seq !== requestRef.current) return;
        setItems(data.items);
        setTotal(data.total);
        setNextCursor(data.nextCursor);
        setError(null);
      })
      .catch((cause) => {
        if (seq !== requestRef.current) return;
        setError(toErrorMessage(cause, "会话列表加载失败"));
      })
      .finally(() => {
        if (seq === requestRef.current) setLoading(false);
      });
  }, [debouncedQuery, initial, reloadKey]);

  const loadMore = React.useCallback(async () => {
    if (!nextCursor || loading || loadingMore) return;
    setLoadingMore(true);
    const seq = requestRef.current;
    try {
      const data = await listAgentConversations({
        q: debouncedQuery || undefined,
        cursor: nextCursor,
        limit: PAGE_SIZE,
      });
      if (seq !== requestRef.current) return;
      // 期间有人提问会把会话顶到最前，续页可能带回已显示的行：按 id 去重而不是信任顺序
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...data.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(data.nextCursor);
      setTotal(data.total);
    } catch (cause) {
      toast.error(toErrorMessage(cause, "加载更多会话失败"));
    } finally {
      setLoadingMore(false);
    }
  }, [debouncedQuery, loading, loadingMore, nextCursor]);

  // IntersectionObserver 的回调只建一次，用 ref 保证它拿到最新的 loadMore
  const loadMoreRef = React.useRef(loadMore);
  React.useEffect(() => {
    loadMoreRef.current = loadMore;
  }, [loadMore]);

  React.useEffect(() => {
    const root = scrollRef.current;
    const target = sentinelRef.current;
    if (!root || !target || !nextCursor) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMoreRef.current();
      },
      { root, rootMargin: "240px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [nextCursor, items.length]);

  const groups = React.useMemo(() => groupConversations(items), [items]);
  const searching = debouncedQuery.length > 0;

  /** 改完标题就地更新列表项：重拉整页会打断正在滚的列表 */
  const handleRenamed = React.useCallback((id: string, title: string) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, title } : item)));
  }, []);

  /**
   * 删掉一条会话：列表里拿掉它，正在跑的流一并掐掉 ——
   * 会话都没了，那条流再写下去就是写进虚空。
   * 删掉的正好是当前会话时回到「新会话」，否则页面会停在一个已不存在的会话上。
   */
  const handleDeleted = React.useCallback(
    (id: string) => {
      setItems((prev) => prev.filter((item) => item.id !== id));
      setTotal((prev) => Math.max(0, prev - 1));
      agentSessions.removeConversation(id);
      if (id === activeId) onSelect(null);
    },
    [activeId, onSelect],
  );

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div className="flex flex-col gap-2 px-2 pt-2 pb-1">
        <Button
          type="button"
          variant="outline"
          onClick={() => onSelect(null)}
          aria-current={activeId ? undefined : "true"}
          className={cn(
            "h-9 w-full justify-start gap-2 rounded-[var(--radius-lg)] border-dashed font-normal",
            activeId ? "text-muted-foreground hover:text-foreground" : "border-primary/40 text-foreground",
          )}
        >
          <PlusIcon className="size-3.5 text-primary" aria-hidden />
          <span className="text-xs">新会话</span>
        </Button>

        <div className="relative">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索会话…"
            aria-label="搜索会话"
            autoFocus={autoFocusSearch}
            className="h-8 rounded-[var(--radius-md)] border-transparent bg-muted/50 pr-8 pl-8 text-xs shadow-none focus-visible:border-ring focus-visible:bg-background"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="清空搜索"
              className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors duration-[var(--motion-quick)] hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <XIcon className="size-3" aria-hidden />
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        className="agent-panel-scroll min-h-0 flex-1 overflow-y-auto px-2 py-1"
      >
        {loading ? (
          <div className="flex flex-col gap-2 px-1 py-1" aria-hidden>
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="flex flex-col gap-1.5 py-1.5">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-2.5 w-1/3" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-2 px-3 py-10 text-center">
            <TriangleAlertIcon className="size-4 text-destructive" aria-hidden />
            <p className="text-xs leading-relaxed text-muted-foreground">{error}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setReloadKey((key) => key + 1)}>
              重试
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-3 py-10 text-center">
            {searching ? (
              <SearchXIcon className="size-5 text-muted-foreground/70" aria-hidden />
            ) : (
              <CircleSlashIcon className="size-5 text-muted-foreground/70" aria-hidden />
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              {searching ? `没有找到「${debouncedQuery}」相关的会话` : "还没有历史会话，从一个问题开始。"}
            </p>
            {searching ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => setQuery("")}>
                清空搜索
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" onClick={() => onSelect(null)}>
                新建会话
              </Button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 pb-2">
            {groups.map((group) => (
              <section key={group.label} aria-label={group.label}>
                <h3
                  className={cn(
                    "sticky top-0 z-10 -mx-1 mb-0.5 px-1.5 py-1 text-[0.65rem] font-medium tracking-wide text-muted-foreground",
                    "backdrop-blur-sm",
                    surface === "popover" ? "bg-popover/90" : "bg-card/90",
                  )}
                >
                  {group.label}
                </h3>
                <ul className="flex flex-col gap-0.5">
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <ConversationRow
                        item={item}
                        active={item.id === activeId}
                        live={runningIds.includes(item.id)}
                        onSelect={() => onSelect(item.id)}
                        onRenamed={handleRenamed}
                        onDeleted={handleDeleted}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            <div ref={sentinelRef} aria-hidden className="h-px w-full" />

            {loadingMore && (
              <p className="flex items-center justify-center gap-1.5 py-3 text-[0.7rem] text-muted-foreground">
                <LoaderIcon className="size-3 animate-spin" aria-hidden />
                加载更多…
              </p>
            )}
            {!nextCursor && !loadingMore && (
              <p className="py-2 text-center text-[0.65rem] text-muted-foreground">
                共 {total} 条会话
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ConversationRow({
  item,
  active,
  live,
  onSelect,
  onRenamed,
  onDeleted,
}: {
  item: AgentConversationSummaryDto;
  active: boolean;
  /** 仓库里有在跑的流：比库里的 lastStatus 更实时，切换会话也能看到 */
  live: boolean;
  onSelect: () => void;
  onRenamed: (id: string, title: string) => void;
  onDeleted: (id: string) => void;
}) {
  const status = item.lastStatus ? STATUS_LABEL[item.lastStatus] : undefined;
  const editor = useConversationTitleEditor({
    conversationId: item.id,
    title: item.title,
    onSaved: (title) => onRenamed(item.id, title),
  });

  // 编辑态：整行换成输入框（行内编辑，不弹窗）
  if (editor.editing) {
    return (
      <div className="flex items-center gap-1 px-1 py-1">
        <AgentTitleInput editor={editor} className="h-7 flex-1 rounded-[var(--radius-sm)] text-xs" />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "group relative flex w-full items-start gap-0.5 rounded-[var(--radius-md)]",
        "transition-colors duration-[var(--motion-quick)] ease-[var(--ease-maple)]",
        "hover:bg-accent/50 focus-within:bg-accent/50",
        active ? "bg-accent/75" : "bg-transparent",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? "true" : undefined}
        title={item.title || "未命名会话"}
        className="flex min-w-0 flex-1 items-start gap-2 rounded-[var(--radius-md)] px-2 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span
          aria-hidden
          className={cn(
            "mt-1.5 size-1.5 shrink-0 rounded-full",
            live ? "bg-primary" : (status?.dot ?? (active ? "bg-primary" : "bg-transparent")),
          )}
        />
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate text-[0.8rem] leading-snug",
              active ? "text-foreground" : "text-foreground/85 group-hover:text-foreground",
            )}
          >
            {item.title || "未命名会话"}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[0.65rem] text-muted-foreground">
            <span>{formatRelative(item.updatedAt)}</span>
            {item.runCount > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{item.runCount} 轮</span>
              </>
            )}
            {live ? (
              <>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-1 text-primary">
                  <LoaderIcon className="size-2.5 animate-spin" aria-hidden />
                  生成中
                </span>
              </>
            ) : status ? (
              <>
                <span aria-hidden>·</span>
                <span className={item.lastStatus === "failed" ? "text-destructive" : undefined}>
                  {status.text}
                </span>
              </>
            ) : null}
          </span>
        </span>
      </button>
      {/* 操作按钮浮在行尾：不占标题宽度，悬停 / 聚焦才显形 */}
      <div className="pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 rounded-[var(--radius-sm)] bg-card/70 p-0.5 opacity-0 backdrop-blur-sm transition-opacity duration-[var(--motion-quick)] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
        <AgentConversationActions
          editor={editor}
          conversationId={item.id}
          title={item.title}
          runCount={item.runCount}
          onDeleted={() => onDeleted(item.id)}
        />
      </div>
    </div>
  );
}
