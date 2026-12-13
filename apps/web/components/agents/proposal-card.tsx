"use client";

import { CheckIcon, FileClockIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ProposalItem } from "./chat-model";

/**
 * 写操作提案卡：批准 / 拒绝都是内联按钮，不再套 Dialog。
 *
 * 浮层本身已经是一个 Sheet，Sheet 里再开 Dialog 会踩 Radix 焦点抢夺的坑；提案确认
 * 只有两个动作，没必要为此再叠一层。本期没有注册任何写工具，这个组件常态不渲染，
 * 但链路（事件 → 卡片 → 确认）已经接通，服务端加写工具时前端不用再改。
 */
const STATUS_TEXT: Record<ProposalItem["status"], string> = {
  pending: "等你确认",
  approved: "已批准，正在执行",
  rejected: "你已拒绝",
  applied: "已写入",
  failed: "执行失败",
  expired: "已过期",
};

export function ProposalCard({
  proposal,
  busy,
  onApprove,
  onReject,
}: {
  proposal: ProposalItem;
  busy: boolean;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}) {
  const pending = proposal.status === "pending";

  return (
    <div className="rounded-[var(--radius-lg)] border border-border/70 bg-card/60 px-3 py-2.5">
      <div className="flex items-start gap-2">
        <FileClockIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">
            提案 · <span className="font-mono">{proposal.toolKey}</span> · {STATUS_TEXT[proposal.status]}
          </p>
          <p className="mt-1 text-sm break-words text-foreground/90">{proposal.summary}</p>
          {proposal.errorMessage && (
            <p className="mt-1 text-xs text-destructive">{proposal.errorMessage}</p>
          )}
        </div>
      </div>

      {pending && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="default"
            className="gap-1.5"
            disabled={busy}
            onClick={() => onApprove(proposal.id)}
          >
            <CheckIcon className="size-3.5" aria-hidden />
            {busy ? "提交中…" : "批准执行"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="gap-1.5"
            disabled={busy}
            onClick={() => onReject(proposal.id)}
          >
            <XIcon className="size-3.5" aria-hidden />
            拒绝
          </Button>
        </div>
      )}
    </div>
  );
}
