import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type EmptyStateProps = {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  /** 引导动作：按钮或链接，由调用方决定 */
  action?: ReactNode;
  className?: string;
  /** 用更轻的样式嵌在列表里 */
  compact?: boolean;
};

/** 空状态：列表 / 搜索 / 空间无内容时统一形态，避免"空白一片" */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  compact = false,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-[var(--radius-xl)] border border-dashed border-border/80 bg-card/40 text-center",
        compact ? "gap-2 px-5 py-8" : "gap-3 px-6 py-14",
        className,
      )}
    >
      {icon && (
        <span
          aria-hidden
          className="mb-1 grid size-11 place-items-center rounded-full bg-accent text-accent-foreground"
        >
          {icon}
        </span>
      )}
      <p className="font-serif text-base font-medium tracking-tight text-balance">{title}</p>
      {description && (
        <p className="max-w-md text-sm leading-relaxed text-muted-foreground text-pretty">
          {description}
        </p>
      )}
      {action && <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}
