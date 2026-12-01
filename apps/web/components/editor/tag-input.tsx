"use client";

/**
 * 标签输入：已有标签点选 + 自由输入新建，已选项以 chip 展示可移除。
 * 只维护「标签名数组」，服务端会用 tagNames upsert 并整体替换关联。
 */
import * as React from "react";
import { HashIcon, XIcon } from "lucide-react";
import type { TagDto } from "@maple/shared";

import { cn } from "@/lib/utils";

const MAX_TAG_LENGTH = 50;

type TagInputProps = {
  /** 输入框 id，供外部 label 关联 */
  id: string;
  value: string[];
  suggestions: TagDto[];
  onChange: (tagNames: string[]) => void;
  disabled?: boolean;
  /** 字段级错误（来自服务端校验） */
  error?: string;
};

export function TagInput({ id, value, suggestions, onChange, disabled, error }: TagInputProps) {
  const [draft, setDraft] = React.useState("");
  const [localError, setLocalError] = React.useState<string | null>(null);
  const hintId = `${id}-hint`;

  const selected = React.useMemo(() => new Set(value), [value]);
  const candidates = React.useMemo(
    () => suggestions.filter((tag) => !selected.has(tag.name)).slice(0, 12),
    [selected, suggestions],
  );

  function commit(raw: string) {
    const name = raw.trim().replace(/^#+/, "");
    if (!name) {
      setDraft("");
      return;
    }
    if (name.length > MAX_TAG_LENGTH) {
      setLocalError(`单个标签最多 ${MAX_TAG_LENGTH} 个字符`);
      return;
    }
    if (selected.has(name)) {
      setDraft("");
      setLocalError(null);
      return;
    }
    onChange([...value, name]);
    setDraft("");
    setLocalError(null);
  }

  function remove(name: string) {
    onChange(value.filter((tag) => tag !== name));
  }

  const message = localError ?? error;

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="已选标签">
          {value.map((name) => (
            <li key={name}>
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 py-0.5 pr-1 pl-2 text-xs text-foreground">
                <span className="max-w-40 truncate">{name}</span>
                <button
                  type="button"
                  className="grid size-4 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
                  aria-label={`移除标签 ${name}`}
                  disabled={disabled}
                  onClick={() => remove(name)}
                >
                  <XIcon className="size-3" aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="relative">
        <HashIcon
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          id={id}
          type="text"
          value={draft}
          disabled={disabled}
          autoComplete="off"
          placeholder="输入标签后回车，或点下方已有标签"
          aria-describedby={hintId}
          aria-invalid={message ? true : undefined}
          className={cn(
            "h-9 w-full rounded-lg border border-input bg-transparent pr-2.5 pl-8 text-sm outline-none transition-colors",
            "placeholder:text-muted-foreground/70",
            "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40",
            "disabled:cursor-not-allowed disabled:opacity-60",
            "dark:bg-input/30",
            message && "border-destructive/70 focus-visible:border-destructive focus-visible:ring-destructive/20",
          )}
          onChange={(event) => {
            setDraft(event.target.value);
            setLocalError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "," || event.key === "，") {
              event.preventDefault();
              commit(draft);
              return;
            }
            if (event.key === "Backspace" && draft.length === 0 && value.length > 0) {
              event.preventDefault();
              remove(value[value.length - 1]);
            }
          }}
          onBlur={() => commit(draft)}
        />
      </div>

      <p id={hintId} className={cn("text-xs", message ? "text-destructive" : "text-muted-foreground")}>
        {message ?? `回车或逗号确认，单个标签不超过 ${MAX_TAG_LENGTH} 字`}
      </p>

      {candidates.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {candidates.map((tag) => (
            <button
              key={tag.id}
              type="button"
              disabled={disabled}
              onClick={() => commit(tag.name)}
              className="rounded-full border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60"
            >
              + {tag.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
