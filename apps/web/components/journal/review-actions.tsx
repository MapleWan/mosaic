"use client";

import type { ReviewAction, WeeklyReviewDto } from "@maple/shared";
import { ArrowUpRightIcon, CheckIcon, ListPlusIcon, Repeat2Icon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDayShort, shiftDay, weekdayLabel } from "./journal-day";

type ActionProps = {
  review: WeeklyReviewDto;
  busy: boolean;
  adopt: (suggestion: string, day: string) => void;
  toggle: (todo: NonNullable<ReviewAction["todo"]>) => void;
};

function ActionList({ actions, busy, toggle }: Pick<ActionProps, "busy" | "toggle"> & { actions: ReviewAction[] }) {
  return (
    <ul className="mt-2 divide-y divide-border/70 text-sm">
      {actions.map(({ day, suggestion, todo }) => (
        <li className="py-3 last:pb-0" key={suggestion}>
          <label className="flex items-start gap-2 leading-relaxed">
            {todo && (
              <input type="checkbox" checked={todo.done} disabled={busy} onChange={() => toggle(todo)}
                className="mt-1 size-4 shrink-0 cursor-pointer accent-primary" />
            )}
            <span className={cn("wrap-anywhere", (!todo || todo.done) && "text-muted-foreground line-through")}>
              {todo?.text ?? suggestion}
            </span>
          </label>
          <div className={cn("mt-1 flex items-center gap-2 text-xs text-muted-foreground", todo && "ml-6")}>
            {todo ? (
              <Link className="inline-flex items-center gap-0.5 hover:text-primary" href={`/journal?day=${day}`}>
                {formatDayShort(day)} <ArrowUpRightIcon className="size-3" />
              </Link>
            ) : formatDayShort(day)}
            <span>{!todo ? "已移除" : todo.done ? "已完成" : "未完成"}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ReviewActions({ review, busy, adopt, toggle }: ActionProps) {
  const { previousActions, actions, report, weekStart, today } = review;
  const dates = Array.from({ length: 7 }, (_, index) => shiftDay(weekStart, 7 + index)).filter((day) => day >= today);
  const pending = report?.suggestions.filter((text) => !actions.some((a) => a.suggestion === text)) ?? [];
  const previous = shiftDay(weekStart, -7);
  const remaining = previousActions.filter((action) => action.todo);
  return (
    <aside className="min-w-0 space-y-4">
      <section className="glass-panel-soft rounded-[var(--radius-xl)] p-5">
        <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
          <Repeat2Icon className="size-4 text-primary" />上周回访
        </h2>
        {previousActions.length ? (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              {remaining.length ? `已完成 ${remaining.filter((item) => item.todo?.done).length} / ${remaining.length} 项` : "待办已全部移除"}
            </p>
            <ActionList actions={previousActions} busy={busy} toggle={toggle} />
          </>
        ) : (
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">上周没有采纳建议。这周采纳的建议，下周会出现在这里。</p>
        )}
        <Link href={`/journal/review?day=${previous}`} className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline">
          查看上周复盘 <ArrowUpRightIcon className="size-3" />
        </Link>
      </section>
      {(pending.length > 0 || actions.length > 0) && (
        <section className="glass-panel-soft rounded-[var(--radius-xl)] p-5">
          <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
            <ListPlusIcon className="size-4 text-primary" />下一步
          </h2>
          {pending.length > 0 && (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {dates.length ? "选定日期后，采纳的建议会加入当天待办。" : "这周的计划时间已过，建议仅供回看。"}
            </p>
          )}
          {pending.map((text) => (
            <form key={text} className="mt-4 border-t border-border/70 pt-4"
              onSubmit={(event) => {
                event.preventDefault();
                const day = new FormData(event.currentTarget).get("day");
                if (typeof day === "string") adopt(text, day);
              }}>
              <p className="text-sm leading-relaxed wrap-anywhere">{text}</p>
              {dates.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <select name="day" aria-label={`安排日期 · ${text}`} disabled={busy}
                    className="h-8 min-w-0 flex-1 rounded-lg border bg-card px-1.5 text-xs">
                    {dates.map((day) => <option key={day} value={day}>{formatDayShort(day)} {weekdayLabel(day)}</option>)}
                  </select>
                  <Button type="submit" variant="outline" disabled={busy} className="text-xs">
                    <CheckIcon />采纳
                  </Button>
                </div>
              )}
            </form>
          ))}
          {actions.length > 0 && (
            <div className="mt-4 border-t border-border/70 pt-4">
              <p className="text-xs font-medium text-primary">已采纳 · {actions.length}</p>
              <ActionList actions={actions} busy={busy} toggle={toggle} />
            </div>
          )}
        </section>
      )}
    </aside>
  );
}
