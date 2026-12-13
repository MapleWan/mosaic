"use client";

import { SparklesIcon } from "lucide-react";

import { AgentRunStatus } from "./agent-run-status";
import { AgentToolTrace } from "./agent-tool-trace";
import { MarkdownClient } from "@/components/markdown/markdown-client";
import { ProposalCard } from "./proposal-card";
import { cn } from "@/lib/utils";
import type { ChatEntry, ProposalItem } from "./chat-model";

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
  agentTitle,
  cancelling,
  onCancel,
  onProposalDecision,
  proposalBusy,
}: {
  entry: ChatEntry;
  compact?: boolean;
  /** 目录里的智能体标题，用于补齐历史回放里没有 agent.started 的情况 */
  agentTitle?: string;
  cancelling: boolean;
  onCancel: () => void;
  onProposalDecision: (proposalId: string, action: "approve" | "reject") => void;
  proposalBusy: string | null;
}) {
  if (entry.kind === "user") {
    return (
      <li className="flex justify-end">
        <div
          className={cn(
            "max-w-[88%] rounded-[var(--radius-lg)] rounded-br-sm bg-accent/70 px-3.5 py-2 text-sm leading-relaxed break-words text-accent-foreground",
            compact && "text-[0.82rem]",
          )}
        >
          <p className="whitespace-pre-wrap">{entry.text}</p>
        </div>
      </li>
    );
  }

  const running = entry.state === "running";
  // 流式途中一个字都还没到时不渲染空气泡，否则会闪出一个只有状态条的空壳
  const showBody =
    entry.text.trim().length > 0 || entry.tools.length > 0 || entry.proposals.length > 0;

  return (
    <li className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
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

      <AgentRunStatus
        state={entry.state}
        usage={entry.usage}
        cancelling={cancelling}
        onCancel={onCancel}
      />
    </li>
  );
}
