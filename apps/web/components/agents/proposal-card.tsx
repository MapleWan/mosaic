"use client";

import { CheckIcon, FileClockIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ProposalItem } from "./chat-model";

/**
 * 写操作提案卡：批准 / 拒绝都是内联按钮，不再套 Dialog。
 *
 * 浮层本身已经是一个 Sheet，Sheet 里再开 Dialog 会踩 Radix 焦点抢夺的坑；提案确认
 * 只有两个动作，没必要为此再叠一层。
 *
 * 卡上除了摘要，还要展示**即将写入的内容**：用户是在这里做「批不批」的决定的，
 * 只给一句「向 2026-01-01 追加待办」他没法判断该不该批，所以按 toolKey 渲染入参预览。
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
          <ProposalArgsPreview toolKey={proposal.toolKey} args={proposal.args} />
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

/** 日志草稿最长能到 20 万字，卡片上只给开头一段（完整内容用户可以在日志页看） */
const CONTENT_PREVIEW_CHARS = 600;

/**
 * 按工具渲染「即将写入的内容」。
 *
 * 不做通用 JSON 打印：那是给开发看的，不是给用户做决定的依据。
 * 每种工具挑出真正需要判断的字段——待办列清单、日志给正文、修改列变更项。
 */
function ProposalArgsPreview({ toolKey, args }: { toolKey: string; args: unknown }) {
  const record = isRecord(args) ? args : null;
  if (!record) {
    return null;
  }

  if (toolKey === "journal.addTodos") {
    return <TodosPreview day={asString(record.day)} items={asArray(record.items)} />;
  }
  if (toolKey === "journal.saveEntry") {
    return (
      <EntryPreview
        day={asString(record.day)}
        mode={asString(record.mode) ?? "append"}
        contentMd={asString(record.contentMd) ?? ""}
      />
    );
  }
  if (toolKey === "journal.updateTodo") {
    return <TodoUpdatePreview record={record} />;
  }
  if (toolKey === "journal.deleteTodo") {
    return <DetailBox label="待办 id" value={asString(record.id) ?? ""} />;
  }
  if (toolKey === "journal.checkin") {
    const checkedIn = record.checkedIn === true;
    return (
      <DetailBox
        label={checkedIn ? "打卡" : "取消打卡"}
        value={asString(record.day) ?? ""}
      />
    );
  }
  if (toolKey === "journal.applyTodoTemplate") {
    return (
      <DetailBox
        label="套用到"
        value={`${asString(record.day) ?? ""}（模板 ${asString(record.templateId) ?? ""}）`}
      />
    );
  }
  return null;
}

function TodosPreview({ day, items }: { day: string | null; items: unknown[] }) {
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="mt-2 rounded-[var(--radius-md)] border border-border/60 bg-background/40 px-2.5 py-2">
      {day && <p className="text-xs text-muted-foreground">{day} 待办</p>}
      <ul className="mt-1 space-y-1">
        {items.map((item, index) => {
          const todo = isRecord(item) ? item : null;
          const text = todo ? asString(todo.text) ?? "" : String(item ?? "");
          const time = todo ? formatTimeRange(todo.startTime, todo.endTime) : null;
          return (
            <li key={index} className="text-xs break-words text-foreground/80">
              · {text}
              {time && <span className="ml-1 text-muted-foreground">{time}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function EntryPreview({ day, mode, contentMd }: { day: string | null; mode: string; contentMd: string }) {
  const truncated = contentMd.length > CONTENT_PREVIEW_CHARS;
  return (
    <div className="mt-2 rounded-[var(--radius-md)] border border-border/60 bg-background/40 px-2.5 py-2">
      <p className="text-xs text-muted-foreground">
        {day ?? ""} 日志正文（{mode === "replace" ? "整篇覆盖" : "追加到已有正文之后"}）
      </p>
      <pre className="mt-1 max-h-64 overflow-auto text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground/80">
        {truncated ? `${contentMd.slice(0, CONTENT_PREVIEW_CHARS)}…` : contentMd}
      </pre>
      {truncated && <p className="mt-1 text-xs text-muted-foreground">内容较长，已截断显示</p>}
    </div>
  );
}

function TodoUpdatePreview({ record }: { record: Record<string, unknown> }) {
  const changes: string[] = [];
  if (record.done !== undefined) {
    changes.push(record.done === true ? "标记为已完成" : "取消完成");
  }
  if (typeof record.text === "string") {
    changes.push(`文本改为「${record.text}」`);
  }
  if (record.startTime !== undefined || record.endTime !== undefined) {
    changes.push(`时间调整为 ${asString(record.startTime) ?? "不限"} - ${asString(record.endTime) ?? "不限"}`);
  }
  if (changes.length === 0) {
    return null;
  }
  return <DetailBox label={`待办 ${asString(record.id) ?? ""}`} value={changes.join("、")} />;
}

function DetailBox({ label, value }: { label: string; value: string }) {
  if (!value) {
    return null;
  }
  return (
    <div className="mt-2 rounded-[var(--radius-md)] border border-border/60 bg-background/40 px-2.5 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-xs break-words text-foreground/80">{value}</p>
    </div>
  );
}

function formatTimeRange(start: unknown, end: unknown): string | null {
  const from = asString(start);
  const to = asString(end);
  if (!from && !to) {
    return null;
  }
  return `${from ?? "不限"} - ${to ?? "不限"}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}