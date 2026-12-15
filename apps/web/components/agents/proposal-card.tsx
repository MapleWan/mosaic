"use client";

import * as React from "react";
import { CheckIcon, ChevronRightIcon, FileClockIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AgentProposalResolution, ProposalInteraction } from "@maple/shared";
import type { ProposalItem } from "./chat-model";

/**
 * 写操作提案卡：批准 / 拒绝都是内联按钮，不再套 Dialog。
 *
 * 浮层本身已经是一个 Sheet，Sheet 里再开 Dialog 会踩 Radix 焦点抢夺的坑；提案确认
 * 只有两个动作，没必要为此再叠一层。
 *
 * 卡上除了摘要，还要展示**即将写入的内容**：用户是在这里做「批不批」的决定的，
 * 只给一句「向 2026-01-01 追加待办」他没法判断该不该批，所以按 toolKey 渲染入参预览。
 *
 * 带 interaction 的提案额外渲染选择 / 输入控件（服务端在 approve 时把结果合并进
 * args 再复验）；multiFilter 直接替掉静态预览，避免同一份候选列表画两遍。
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
  onApprove: (id: string, resolution?: AgentProposalResolution) => void;
  onReject: (id: string) => void;
}) {
  const pending = proposal.status === "pending";
  const interaction = pending ? proposal.interaction : null;

  // multiFilter 默认全选：交互的语义是「从候选里挑」，不是「逼用户逐项勾选才能推进」
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(
    () => new Set(proposal.interaction?.type === "multiFilter" ? proposal.interaction.options.map((o) => o.value) : []),
  );
  const [choice, setChoice] = React.useState<string | null>(null);
  const [text, setText] = React.useState("");

  // 终态提案默认折叠成一行：结论已定，预览内容继续铺在对话里只会挡住审批后的总结。
  // 待确认必须展开着（用户要在这里做决定）；失败自动展开，把 errorMessage 摆出来。
  // 手动点标题行仍可随时展开 / 收起。
  const [open, setOpen] = React.useState(pending);
  const lastStatus = React.useRef(proposal.status);
  React.useEffect(() => {
    if (lastStatus.current === proposal.status) return;
    lastStatus.current = proposal.status;
    setOpen(proposal.status === "pending" || proposal.status === "failed");
  }, [proposal.status]);

  const multiFilter = interaction?.type === "multiFilter" ? interaction : null;
  const selectedCount = multiFilter ? multiFilter.options.filter((o) => selected.has(o.value)).length : 0;
  // 全不勾 / 没选 / 没填时拦住批准：服务端也会 400，但让按钮先灰掉比点了才报错好
  const resolutionReady =
    !interaction ||
    (interaction.type === "multiFilter"
      ? selectedCount > 0
      : interaction.type === "single"
        ? choice !== null
        : text.trim().length > 0);

  function buildResolution(): AgentProposalResolution | undefined {
    if (!interaction) return undefined;
    if (interaction.type === "multiFilter") {
      // 全选就不发 resolution：原 args 即结果，也让服务端少做一次无意义的合并
      if (selectedCount === interaction.options.length) return undefined;
      return { selected: interaction.options.filter((o) => selected.has(o.value)).map((o) => o.value) };
    }
    if (interaction.type === "single") return choice ? { value: choice } : undefined;
    return text.trim() ? { value: text.trim() } : undefined;
  }

  return (
    <div className="rounded-[var(--radius-lg)] border border-border/70 bg-card/60 px-3 py-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        title={open ? "收起提案详情" : "展开提案详情"}
        className="flex w-full items-start gap-2 rounded-[var(--radius-md)] text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ProposalStatusIcon status={proposal.status} />
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block text-xs text-muted-foreground",
              proposal.status === "failed" && "text-destructive",
            )}
          >
            提案 · <span className="font-mono">{proposal.toolKey}</span> · {STATUS_TEXT[proposal.status]}
          </span>
          <span className="mt-1 block text-sm break-words text-foreground/90">{proposal.summary}</span>
        </span>
        <ChevronRightIcon
          className={cn(
            "mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--motion-quick)]",
            open && "rotate-90",
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div className="ml-6">
          {multiFilter ? (
            <MultiFilterPicker
              interaction={multiFilter}
              selected={selected}
              selectedCount={selectedCount}
              onChange={setSelected}
            />
          ) : (
            <ProposalArgsPreview toolKey={proposal.toolKey} args={proposal.args} />
          )}
          {interaction?.type === "single" && (
            <SinglePicker interaction={interaction} value={choice} onChange={setChoice} />
          )}
          {interaction?.type === "text" && (
            <TextPicker interaction={interaction} value={text} onChange={setText} />
          )}
          {proposal.errorMessage && (
            <p className="mt-1 text-xs text-destructive">{proposal.errorMessage}</p>
          )}
        </div>
      )}

      {pending && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="default"
            className="gap-1.5"
            disabled={busy || !resolutionReady}
            onClick={() => onApprove(proposal.id, buildResolution())}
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
          {multiFilter && !resolutionReady && (
            <span className="text-xs text-muted-foreground">至少勾选一条</span>
          )}
        </div>
      )}
    </div>
  );
}

/** 状态图标：待确认 / 成功 / 失败 / 拒绝一眼可辨，折叠后剩这一行也能看出结论 */
function ProposalStatusIcon({ status }: { status: ProposalItem["status"] }) {
  if (status === "approved" || status === "applied") {
    return <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />;
  }
  if (status === "failed") {
    return <XIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />;
  }
  if (status === "rejected") {
    return <XIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />;
  }
  return <FileClockIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

/** 交互控件统一装这个框：与入参预览同构，视觉上是「卡中卡」 */
function PickerFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-2 rounded-[var(--radius-md)] border border-border/60 bg-background/40 px-2.5 py-2">
      {children}
    </div>
  );
}

function MultiFilterPicker({
  interaction,
  selected,
  selectedCount,
  onChange,
}: {
  interaction: Extract<ProposalInteraction, { type: "multiFilter" }>;
  selected: ReadonlySet<string>;
  selectedCount: number;
  onChange: (next: ReadonlySet<string>) => void;
}) {
  return (
    <PickerFrame>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {interaction.label}（{selectedCount}/{interaction.options.length}）
        </p>
        <span className="flex gap-1.5 text-xs">
          <button
            type="button"
            className="underline underline-offset-2 text-muted-foreground hover:text-foreground"
            onClick={() => onChange(new Set(interaction.options.map((o) => o.value)))}
          >
            全选
          </button>
          <button
            type="button"
            className="underline underline-offset-2 text-muted-foreground hover:text-foreground"
            onClick={() => onChange(new Set())}
          >
            清空
          </button>
        </span>
      </div>
      <ul className="mt-1.5 space-y-1">
        {interaction.options.map((option) => {
          const checked = selected.has(option.value);
          return (
            <li key={option.value}>
              <label className="flex cursor-pointer items-start gap-1.5 text-xs break-words text-foreground/85">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(option.value);
                    else next.delete(option.value);
                    onChange(next);
                  }}
                  className="mt-0.5 size-3.5 shrink-0 accent-primary"
                />
                <span>{option.label}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </PickerFrame>
  );
}

function SinglePicker({
  interaction,
  value,
  onChange,
}: {
  interaction: Extract<ProposalInteraction, { type: "single" }>;
  value: string | null;
  onChange: (next: string) => void;
}) {
  return (
    <PickerFrame>
      <p className="text-xs text-muted-foreground">{interaction.label}</p>
      <ul className="mt-1.5 space-y-1">
        {interaction.options.map((option) => (
          <li key={option.value}>
            <label className="flex cursor-pointer items-start gap-1.5 text-xs break-words text-foreground/85">
              <input
                type="radio"
                checked={value === option.value}
                onChange={() => onChange(option.value)}
                className="mt-0.5 size-3.5 shrink-0 accent-primary"
              />
              <span>{option.label}</span>
            </label>
          </li>
        ))}
      </ul>
    </PickerFrame>
  );
}

function TextPicker({
  interaction,
  value,
  onChange,
}: {
  interaction: Extract<ProposalInteraction, { type: "text" }>;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <PickerFrame>
      <label className="block text-xs text-muted-foreground">{interaction.label}</label>
      <input
        type="text"
        value={value}
        maxLength={interaction.maxLength}
        placeholder={interaction.placeholder ?? undefined}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-[var(--radius-md)] border border-border/60 bg-background/60 px-2 py-1 text-xs outline-none focus:border-primary/50"
      />
    </PickerFrame>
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