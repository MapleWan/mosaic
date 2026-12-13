"use client";

import * as React from "react";
import { CheckIcon, CopyIcon, SparklesIcon } from "lucide-react";
import { toast } from "sonner";

import { AgentRunStatus } from "./agent-run-status";
import { AgentToolTrace } from "./agent-tool-trace";
import { MarkdownClient } from "@/components/markdown/markdown-client";
import { ProposalCard } from "./proposal-card";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import type { ChatEntry, ProposalItem } from "./chat-model";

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
}: {
  entry: ChatEntry;
  compact?: boolean;
  /** 仅限本轮新出现的条目：历史回放不做入场动画，避免刷新时整列重播 */
  animateIn?: boolean;
  /** 目录里的智能体标题，用于补齐历史回放里没有 agent.started 的情况 */
  agentTitle?: string;
  cancelling: boolean;
  onCancel: () => void;
  onProposalDecision: (proposalId: string, action: "approve" | "reject") => void;
  proposalBusy: string | null;
}) {
  if (entry.kind === "user") {
    return (
      <li className={cn("group flex flex-col items-end gap-1", animateIn && "agent-entry-in")}>
        <div
          className={cn(
            "max-w-[88%] rounded-[var(--radius-lg)] rounded-br-sm bg-accent/70 px-3.5 py-2 text-sm leading-relaxed break-words text-accent-foreground",
            compact && "text-[0.82rem]",
          )}
        >
          <p className="whitespace-pre-wrap">{entry.text}</p>
        </div>
        <CopyMessageButton text={entry.text} label="复制这条问题" />
      </li>
    );
  }

  const running = entry.state === "running";
  // 流式途中一个字都还没到时不渲染空气泡，否则会闪出一个只有状态条的空壳
  const showBody =
    entry.text.trim().length > 0 || entry.tools.length > 0 || entry.proposals.length > 0;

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
          {entry.text.trim() ? (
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

          {entry.proposals.map((proposal: ProposalItem) => (
            <ProposalCard
              key={proposal.id}
              proposal={proposal}
              busy={proposalBusy === proposal.id}
              onApprove={(id) => onProposalDecision(id, "approve")}
              onReject={(id) => onProposalDecision(id, "reject")}
            />
          ))}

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
        {entry.text.trim().length > 0 && (
          <CopyMessageButton text={entry.text} label="复制回答" />
        )}
      </div>
    </li>
  );
}
