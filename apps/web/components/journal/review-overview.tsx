"use client";

import type { WeeklyReviewDto } from "@maple/shared";
import { CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDayLabel, formatDayShort, isRealDay, shiftDay, weekdayLabel } from "./journal-day";

export function ReviewOverview({ review }: { review: WeeklyReviewDto }) {
  const { weekStart, today, days, stats } = review;
  const end = days[6].day;
  const current = end >= today;
  const previous = shiftDay(weekStart, -7);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  function go(day: string) {
    if (!isRealDay(day) || day > today || (day >= weekStart && day <= end)) return;
    startTransition(() => router.push("/journal/review" + (day === today ? "" : "?day=" + day)));
  }
  const metrics = [
    ["待办完成", stats.total ? `${stats.done}/${stats.total}` : "—"],
    ["完成率", stats.total ? Math.round(100 * stats.done / stats.total) + "%" : "—"],
    ["日志", stats.logs + " 天"],
    ["打卡", stats.checkins + " 天"],
    ["便笺更新", stats.notes + " 张"],
    ["文章更新", stats.posts + " 篇"],
  ];
  return (
    <section aria-label="一周概览" aria-busy={pending} className="glass-panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-primary/5 px-4 py-3 sm:px-6">
        <h2 className="font-serif text-base font-semibold tracking-tight sm:text-lg">
          {formatDayLabel(weekStart)} — {weekStart.slice(0, 4) === end.slice(0, 4) ? formatDayShort(end) : formatDayLabel(end)}
        </h2>
        <div className="flex items-center gap-1">
          {!current && (
            <Button variant="ghost" size="sm" onClick={() => go(today)} disabled={pending}>回到本周</Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="上一周" title="上一周"
            onClick={() => go(previous)} disabled={pending || previous < "1000-01-08"}>
            <ChevronLeftIcon />
          </Button>
          <label className="relative flex size-7 items-center justify-center rounded-lg hover:bg-muted focus-within:ring-2 focus-within:ring-ring" title="选一天查看所在周">
            <CalendarDaysIcon className="size-4" aria-hidden />
            <input type="date" aria-label="选一天查看所在周" value={weekStart} min="1000-01-08" max={today}
              className="absolute inset-0 h-full w-full min-w-0 cursor-pointer opacity-0"
              disabled={pending} onClick={(e) => e.currentTarget.showPicker?.()}
              onChange={(e) => go(e.currentTarget.value)} />
          </label>
          <Button variant="ghost" size="icon-sm" aria-label="下一周" title="下一周"
            onClick={() => go(shiftDay(weekStart, 7))} disabled={pending || current}>
            <ChevronRightIcon />
          </Button>
        </div>
      </div>

      <div className={cn("px-4 py-5 sm:px-6", pending && "opacity-50")}>
        <dl className="grid grid-cols-3 gap-y-4 sm:grid-cols-6">
          {metrics.map(([label, value]) => (
            <div key={label} className="pl-2 sm:pl-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 font-serif text-xl font-semibold tabular-nums sm:text-2xl">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-5 grid grid-cols-7 gap-1 sm:gap-2">
          {days.map(({ day, total, done, hasLog, checkedIn }) => {
            const future = day > today;
            const progress = total ? Math.round(100 * done / total) : 0;
            const description = [
              formatDayShort(day), weekdayLabel(day), future ? "尚未到来" : total ? `完成 ${done}/${total} 项待办` : "没有待办",
              hasLog && "有日志", checkedIn && "已打卡",
            ].filter(Boolean).join(" · ");
            const body = (
              <>
                <span className={cn("block text-xs", day === today ? "font-medium text-primary" : "text-muted-foreground")}>
                  {day === today ? "今天" : weekdayLabel(day)}
                </span>
                <span className="my-1 block font-medium tabular-nums">{Number(day.slice(-2))}</span>
                <span className="block h-1 overflow-hidden rounded-full bg-foreground/10">
                  <span className="block h-full rounded-full bg-primary" style={{ width: total ? (100 * done / total) + "%" : 0 }} />
                </span>
                <span className="mt-1.5 flex h-4 items-center justify-center gap-0.5 font-mono text-[10px] text-muted-foreground sm:gap-1 sm:text-[11px]">
                  {hasLog && <span className="size-1 shrink-0 rounded-full bg-primary sm:size-1.5" />}
                  {total ? (
                    <>
                      <span className="sm:hidden">{total >= 10 ? progress + "%" : done + "/" + total}</span>
                      <span className="hidden sm:inline">{done}/{total}</span>
                    </>
                  ) : !hasLog && "–"}
                </span>
              </>
            );
            const style = "rounded-xl px-1 py-2 text-center text-sm sm:px-3";
            return future ? (
              <div key={day} title={description} className={cn(style, "opacity-45")}>{body}</div>
            ) : (
              <Link key={day} title={description} aria-label={description} href={`/journal?day=${day}`}
                className={cn(style, "transition-colors hover:bg-accent", day === today ? "bg-primary/10 ring-1 ring-primary/30" : "bg-muted/65")}>
                {body}
              </Link>
            );
          })}
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="h-1 w-3 rounded-full bg-primary" />待办完成进度</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-primary" />有日志</span>
          <span className="sm:ml-auto">{current ? "统计至今天" : "点击日期查看记录"}</span>
        </p>
      </div>
    </section>
  );
}
