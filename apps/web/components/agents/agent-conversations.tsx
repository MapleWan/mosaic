"use client";

import Link from "next/link";
import { HistoryIcon, PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AgentConversationSummaryDto } from "@maple/shared";

/** 状态点：只在「不是成功」时出现，正常历史不需要额外噪音 */
const STATUS_DOT: Record<string, string> = {
  failed: "bg-destructive",
  cancelled: "bg-muted-foreground/50",
  running: "bg-primary",
  queued: "bg-primary",
  awaiting_confirm: "bg-primary",
};

/**
 * 会话切换条。
 *
 * 保持单栏：条子里只放最近几条，全量收进右侧 Sheet —— 搬一套左侧双栏进来，
 * 移动端就得再发明一个折叠行为，那是第三份要维护的导航状态。
 */
export function AgentConversations({
  items,
  activeId,
  total,
}: {
  items: AgentConversationSummaryDto[];
  activeId: string | null;
  total: number;
}) {
  const recent = items.slice(0, 4);

  return (
    <nav aria-label="会话切换" className="mb-5 flex items-stretch gap-2">
      <div className="glass-bar-inline flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-1.5">
        <Link
          href="/agents"
          aria-current={activeId ? undefined : "page"}
          data-active={activeId ? undefined : true}
          className="bar-pill focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <PlusIcon className="size-4" aria-hidden />
          新会话
        </Link>

        {recent.map((item) => {
          const active = item.id === activeId;
          return (
            <Link
              key={item.id}
              href={`/agents?c=${encodeURIComponent(item.id)}`}
              aria-current={active ? "page" : undefined}
              data-active={active || undefined}
              className="bar-pill focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              title={item.title}
            >
              {STATUS_DOT[item.lastStatus ?? ""] && (
                <span
                  aria-hidden
                  className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[item.lastStatus ?? ""])}
                />
              )}
              <span className="max-w-[10rem] truncate">{item.title || "未命名会话"}</span>
            </Link>
          );
        })}

        {recent.length === 0 && (
          <span className="px-2 text-xs text-muted-foreground">还没有历史会话</span>
        )}
      </div>

      {total > recent.length && (
        <Sheet>
          <SheetTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="shrink-0 gap-1.5 rounded-[calc(var(--radius-md)+0.375rem)] px-3 text-xs"
            >
              <HistoryIcon className="size-4" aria-hidden />
              全部
              <span className="font-mono text-[0.65rem] text-muted-foreground">{total}</span>
            </Button>
          </SheetTrigger>
          <SheetContent
            side="right"
            className="w-full gap-0 p-0 data-[side=right]:sm:max-w-[24rem]"
          >
            <SheetHeader className="border-b border-border/60">
              <SheetTitle>全部会话</SheetTitle>
              <SheetDescription>共 {total} 条，按最近一次提问排序。</SheetDescription>
            </SheetHeader>
            <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3">
              {items.map((item) => (
                <li key={item.id}>
                  <ConversationRow item={item} active={item.id === activeId} />
                </li>
              ))}
            </ul>
          </SheetContent>
        </Sheet>
      )}
    </nav>
  );
}

function ConversationRow({
  item,
  active,
}: {
  item: AgentConversationSummaryDto;
  active: boolean;
}) {
  return (
    // SheetClose 包链接：路由跳走不一定会顺带关掉 Sheet，手动收起来避免下一页顶着一块遮罩
    <SheetClose asChild>
      <Link
        href={`/agents?c=${encodeURIComponent(item.id)}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex flex-col gap-1 rounded-[var(--radius-lg)] border border-transparent px-3 py-2.5 transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          active && "border-border/70 bg-accent/70",
        )}
      >
        <span className="truncate text-sm text-foreground/90">{item.title || "未命名会话"}</span>
        <span className="flex items-center gap-2 text-[0.7rem] text-muted-foreground">
          <span>{formatRelative(item.updatedAt)}</span>
          <span aria-hidden>·</span>
          <span>{item.runCount} 轮</span>
          {STATUS_DOT[item.lastStatus ?? ""] && (
            <>
              <span aria-hidden>·</span>
              <span>{item.lastStatus}</span>
            </>
          )}
        </span>
      </Link>
    </SheetClose>
  );
}
