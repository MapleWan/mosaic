"use client";

import * as React from "react";
import { CheckIcon, CopyIcon, FileClockIcon, SparklesIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { AgentRunStatus } from "./agent-run-status";
import { AgentToolTrace } from "./agent-tool-trace";
import { MarkdownClient } from "@/components/markdown/markdown-client";
import { ProposalCard } from "./proposal-card";
import { ProposalDeck } from "./proposal-deck";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import type { AgentAttachmentDto, AgentProposalResolution } from "@maple/shared";
import type { ChatEntry, ProposalItem } from "./chat-model";
import { turnAnchorId } from "./chat-model";

/**
 * 复制一条消息。
 *
 * 复制的是原始文本（markdown 源文）而不是渲染后的 DOM 文本 —— 用户拿去粘贴到别处时，
 * 标题、代码块、列表的结构要还在。按钮在桌面靠 hover 显形降噪，触屏上始终可见。
 */
function CopyMessageButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = async () => {
    const ok = await copyToClipboard(text);
    if (!ok) {
      toast.error("复制失败，请手动选中文字");
      return;
    }
    setCopied(true);
    toast.success("已复制");
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={() => void copy()}
      aria-label={label}
      title={label}
      className={cn(
        "h-6 gap-1 rounded-full px-2 text-[0.65rem] text-muted-foreground",
        "opacity-0 transition-opacity duration-[var(--motion-quick)] ease-[var(--ease-maple)]",
        "group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100",
      )}
    >
      {copied ? (
        <CheckIcon className="size-3 text-primary" aria-hidden />
      ) : (
        <CopyIcon className="size-3" aria-hidden />
      )}
      {copied ? "已复制" : "复制"}
    </Button>
  );
}

/**
 * 提问附图：缩略图条 + 点开弹窗看大图。
 *
 * 不在新标签页里裸开：聊天里最常见的动作是「放大看一眼」，跳走会丢掉当前会话的
 * 滚动位置；真要看原图时弹窗里单给一个入口。
 */
function AttachmentStrip({
  attachments,
  compact,
}: {
  attachments: AgentAttachmentDto[];
  compact: boolean;
}) {
  const [active, setActive] = React.useState<AgentAttachmentDto | null>(null);

  return (
    <>
      <div className="flex max-w-[88%] flex-wrap justify-end gap-1.5">
        {attachments.map((attachment, index) => (
          <button
            key={attachment.id}
            type="button"
            onClick={() => setActive(attachment)}
            aria-label={`预览附图 ${index + 1}`}
            title="点击查看大图"
            className={cn(
              "block cursor-zoom-in overflow-hidden rounded-[var(--radius-md)] border border-border/60 bg-card/60 transition-colors",
              "hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
            )}
          >
            {/* 图片是用户自己发的，不进 next/image 域名白名单；lazy 避免长会话一次解多张 */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={attachment.thumbUrl}
              alt="提问附图"
              width={attachment.width}
              height={attachment.height}
              loading="lazy"
              className={cn(
                // 保持完整画面：截图里的字不能被裁掉，等比缩到可点的大小
                "max-h-40 w-auto max-w-[12rem] object-contain",
                compact && "max-h-28",
              )}
            />
          </button>
        ))}
      </div>

      <Dialog
        open={active !== null}
        onOpenChange={(open) => {
          if (!open) setActive(null);
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>提问附图</DialogTitle>
            <DialogDescription>
              {active ? `${active.width}×${active.height}` : ""}
            </DialogDescription>
          </DialogHeader>
          {active && (
            <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border/70 bg-muted/40">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={active.url}
                alt="提问附图大图"
                className="mx-auto max-h-[68vh] w-auto max-w-full object-contain"
              />
            </div>
          )}
          <DialogFooter>
            {active && (
              <Button asChild variant="outline" size="sm" className="rounded-full">
                <a href={active.url} target="_blank" rel="noreferrer">
                  在新窗口打开原图
                </a>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * 一条对话气泡。
 *
 * 用户消息按纯文本渲染（那是用户自己写的话，不该被当成 Markdown 执行样式），
 * 助手正文走客户端 Markdown 管线 + `.prose-journal` 紧凑变体：聊天气泡嵌在卡片里，
 * 用阅读页的 1.0625rem / 行高 1.8 会散得像半篇空文章。
 */
export function AgentMessage({
  entry,
  compact = false,
  animateIn = false,
  agentTitle,
  cancelling,
  onCancel,
  onProposalDecision,
  proposalBusy,
  focusedProposalId,
}: {
  entry: ChatEntry;
  compact?: boolean;
  /** 仅限本轮新出现的条目：历史回放不做入场动画，避免刷新时整列重播 */
  animateIn?: boolean;
  /** 目录里的智能体标题，用于补齐历史回放里没有 agent.started 的情况 */
  agentTitle?: string;
  cancelling: boolean;
  onCancel: () => void;
  onProposalDecision: (
    proposalId: string,
    action: "approve" | "reject",
    resolution?: AgentProposalResolution,
  ) => void;
  proposalBusy: string | null;
  /** 「去处理」定位到的提案：透传给堆叠卡把队列翻到那一张 */
  focusedProposalId?: string | null;
}) {
  if (entry.kind === "notice") {
    const icon =
      entry.tone === "success" ? (
        <CheckIcon className="size-3" aria-hidden />
      ) : entry.tone === "error" ? (
        <XIcon className="size-3" aria-hidden />
      ) : (
        <FileClockIcon className="size-3" aria-hidden />
      );

    return (
      <li className={cn("flex justify-center", animateIn && "agent-entry-in")}>
        <p
          role="status"
          className={cn(
            "inline-flex max-w-[92%] items-start gap-1.5 rounded-[var(--radius-lg)] border px-3 py-1.5 text-[0.7rem] leading-relaxed",
            entry.tone === "success" &&
              "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            entry.tone === "error" && "border-destructive/30 bg-destructive/5 text-destructive",
            entry.tone === "muted" && "border-border/70 bg-muted/40 text-muted-foreground",
          )}
        >
          <span className="mt-0.5 shrink-0">{icon}</span>
          <span className="break-words">{entry.text}</span>
        </p>
      </li>
    );
  }

  if (entry.kind === "user") {
    return (
      <li
        id={turnAnchorId(entry.id)}
        className={cn("group flex flex-col items-end gap-1", animateIn && "agent-entry-in")}
      >
        {entry.attachments.length > 0 && (
          <AttachmentStrip attachments={entry.attachments} compact={compact} />
        )}
        {entry.text.trim() && (
          <div
            className={cn(
              "max-w-[88%] rounded-[var(--radius-lg)] rounded-br-sm bg-accent/70 px-3.5 py-2 text-sm leading-relaxed break-words text-accent-foreground",
              compact && "text-[0.82rem]",
            )}
          >
            <p className="whitespace-pre-wrap">{entry.text}</p>
          </div>
        )}
        {entry.text.trim() && <CopyMessageButton text={entry.text} label="复制这条问题" />}
      </li>
    );
  }

  const running = entry.state === "running";
  const hasText = entry.text.trim().length > 0;
  const hasSettleText = entry.settleText.trim().length > 0;
  // 复制的是整条回答：审批前正文 + 审批后总结，与阅读顺序一致
  const copyText = [entry.text, entry.settleText]
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
  // 流式途中一个字都还没到时不渲染空气泡，否则会闪出一个只有状态条的空壳
  const showBody =
    hasText || hasSettleText || entry.tools.length > 0 || entry.proposals.length > 0;

  return (
    <li className={cn("group flex flex-col gap-2", animateIn && "agent-entry-in")}>
      <div className="flex min-h-6 items-center gap-1.5 text-xs text-muted-foreground">
        <span
          aria-hidden
          className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/12 text-primary"
        >
          <SparklesIcon className="size-3" />
        </span>
        <span>{entry.agentTitle ?? agentTitle ?? "智能体"}</span>
      </div>

      {showBody && (
        <div className="flex flex-col gap-2.5">
          {hasText ? (
            <MarkdownClient content={entry.text} className="prose-journal" />
          ) : running ? (
            <p className="text-sm text-muted-foreground">正在组织回答…</p>
          ) : null}

          <AgentToolTrace tools={entry.tools} />

          {entry.artifacts.map((summary, index) => (
            <p key={index} className="text-xs text-muted-foreground">
              产物：{summary}
            </p>
          ))}

          {entry.proposals.length >= 2 ? (
            /* 同一条消息里多个提案走堆叠队列；单条仍用平铺卡片，避免只有一张时假装有「层」 */
            <ProposalDeck
              proposals={entry.proposals}
              proposalBusy={proposalBusy}
              onApprove={(id, resolution) => onProposalDecision(id, "approve", resolution)}
              onReject={(id) => onProposalDecision(id, "reject")}
              focusedProposalId={focusedProposalId}
            />
          ) : (
            entry.proposals.map((proposal: ProposalItem) => (
              <div key={proposal.id} id={`agent-proposal-${proposal.id}`} className="scroll-mt-24">
                <ProposalCard
                  proposal={proposal}
                  busy={proposalBusy === proposal.id}
                  onApprove={(id, resolution) => onProposalDecision(id, "approve", resolution)}
                  onReject={(id) => onProposalDecision(id, "reject")}
                />
              </div>
            ))
          )}

          {/* 审批后的总结落在提案之后：它是用户点完批准 / 拒绝才发生的事 */}
          {hasSettleText && (
            <MarkdownClient content={entry.settleText} className="prose-journal" />
          )}

          {/* 取消也会带一句 errorMessage，但那不是故障；只有真失败才值得红框 */}
          {entry.state === "failed" && entry.failure && (
            <p className="rounded-[var(--radius-lg)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {entry.failure}
            </p>
          )}
        </div>
      )}

      {/* 复制跟在运行状态后面：先看这一轮跑了多久，再决定要不要拿走这段文字 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <AgentRunStatus
          state={entry.state}
          usage={entry.usage}
          cancelling={cancelling}
          onCancel={onCancel}
        />
        {copyText.length > 0 && (
          <CopyMessageButton text={copyText} label="复制回答" />
        )}
      </div>
    </li>
  );
}
