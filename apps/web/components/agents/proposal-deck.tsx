"use client";

import * as React from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AgentProposalResolution } from "@maple/shared";
import type { ProposalItem } from "./chat-model";
import { ProposalCard } from "./proposal-card";

/**
 * 多个提案的堆叠卡（一条消息里 pending ≥ 2 时启用）。
 *
 * 为什么堆叠而不是平铺：一次 run 可以连发多条写提案，而 pending 会阻断发送，
 * 用户本来就要「逐条处理完才能继续」——队列心智比铺满一屏更贴合。
 *
 * 边界处理：
 * - 锚点不丢：每条提案的 `agent-proposal-${id}` 都留在 DOM 里（零尺寸标记），
 *   「去处理」的 getElementById 滚动照常工作，另以 focusedProposalId 通知堆叠定位；
 * - 决策后自动推进到下一条 pending，全部处理完仍保留可翻阅（计数只增不减，不闪回平铺）；
 * - 卡片高度封顶 + 内部滚动，日志卡和普通卡切换时不会把整条消息撑得跳动。
 */
export function ProposalDeck({
  proposals,
  proposalBusy,
  onApprove,
  onReject,
  focusedProposalId,
}: {
  proposals: ProposalItem[];
  proposalBusy: string | null;
  onApprove: (id: string, resolution?: AgentProposalResolution) => void;
  onReject: (id: string) => void;
  /** 「去处理」跳过来的那条：把堆叠翻到它所在的位置 */
  focusedProposalId?: string | null;
}) {
  const firstPending = Math.max(
    0,
    proposals.findIndex((item) => item.status === "pending"),
  );
  const [index, setIndex] = React.useState(firstPending);
  const active = proposals[Math.min(index, proposals.length - 1)];

  // 「去处理」定位：滚动由 agent-chat 负责，这里只负责把堆叠翻到那一张
  React.useEffect(() => {
    if (!focusedProposalId) return;
    const target = proposals.findIndex((item) => item.id === focusedProposalId);
    if (target >= 0) setIndex(target);
  }, [focusedProposalId, proposals]);

  // 当前这张被批准 / 拒绝后（状态不再是 pending）自动推进到下一条待确认，
  // 让用户顺着队列走，而不是每处理一条都要自己找下一条在哪
  React.useEffect(() => {
    if (!active || active.status === "pending") return;
    const after = proposals.findIndex(
      (item, i) => i > index && item.status === "pending",
    );
    if (after >= 0) {
      setIndex(after);
      return;
    }
    const anyPending = proposals.findIndex((item) => item.status === "pending");
    if (anyPending >= 0) setIndex(anyPending);
  }, [active, index, proposals]);

  const pendingCount = proposals.filter((item) => item.status === "pending").length;
  const step = (delta: number) =>
    setIndex((current) => Math.min(proposals.length - 1, Math.max(0, current + delta)));

  // 触摸 / 鼠标横划切换；只在横向位移明显大于纵向时接管，别抢卡片内部的纵向滚动
  const dragStart = React.useRef<{ x: number; y: number } | null>(null);

  return (
    <div
      id={`agent-proposal-deck-${proposals[0]?.id ?? "empty"}`}
      className="scroll-mt-24 outline-none"
      tabIndex={0}
      role="group"
      aria-label={`提案堆叠，共 ${proposals.length} 条，第 ${index + 1} 条`}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          step(-1);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          step(1);
        }
      }}
      onPointerDown={(event) => {
        dragStart.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUp={(event) => {
        const start = dragStart.current;
        dragStart.current = null;
        if (!start) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          step(dx < 0 ? 1 : -1);
        }
      }}
    >
      {/* 锚点标记：让 getElementById(`agent-proposal-${id}`) 无论翻到哪一张都能命中 */}
      {proposals.map((item) => (
        <span key={item.id} id={`agent-proposal-${item.id}`} className="block h-0 overflow-hidden" aria-hidden />
      ))}

      <div className="flex items-center justify-between gap-2 pb-1.5">
        <p className="text-xs text-muted-foreground">
          提案 {index + 1}/{proposals.length}
          {pendingCount > 0 && <span className="ml-1.5 text-amber-600 dark:text-amber-400">待确认 {pendingCount}</span>}
        </p>
        <span className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="上一条提案"
            title="上一条（←）"
            disabled={index <= 0}
            onClick={() => step(-1)}
          >
            <ChevronLeftIcon className="size-3.5" aria-hidden />
          </Button>
          <span className="flex items-center gap-1 px-0.5" aria-hidden>
            {proposals.map((item, i) => (
              <span
                key={item.id}
                className={cn(
                  "size-1.5 rounded-full transition-colors",
                  i === index ? "bg-primary" : item.status === "pending" ? "bg-amber-500/50" : "bg-border",
                )}
              />
            ))}
          </span>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="下一条提案"
            title="下一条（→）"
            disabled={index >= proposals.length - 1}
            onClick={() => step(1)}
          >
            <ChevronRightIcon className="size-3.5" aria-hidden />
          </Button>
        </span>
      </div>

      {/* 堆叠观感：当前卡在流内，后面最多垫两张「露边」的薄层；下方留出叠层空间 */}
      <div className="relative pb-3">
        {index < proposals.length - 1 && (
          <div
            aria-hidden
            className="absolute inset-x-2 bottom-1.5 h-2.5 rounded-[var(--radius-lg)] border border-border/50 bg-card/70 shadow-sm"
          />
        )}
        {index < proposals.length - 2 && (
          <div
            aria-hidden
            className="absolute inset-x-4 bottom-0 h-2.5 rounded-[var(--radius-lg)] border border-border/40 bg-card/50"
          />
        )}
        <div key={active?.id} className="relative max-h-[30rem] overflow-y-auto agent-entry-in">
          {active && (
            <ProposalCard
              proposal={active}
              busy={proposalBusy === active.id}
              onApprove={onApprove}
              onReject={onReject}
            />
          )}
        </div>
      </div>
    </div>
  );
}
