import { CalendarCheckIcon, FlameIcon, ListChecksIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import type { JournalStatsDto } from "@maple/shared";

type StatsBarProps = {
  stats: JournalStatsDto;
  className?: string;
};

/**
 * 工作台顶部三格统计：连续打卡 / 累计记录 / 今日待办进度。
 *
 * 纯展示组件：统计由服务端算好，打卡、勾选待办后由服务端重新取数再重绘。
 */
export function StatsBar({ stats, className }: StatsBarProps) {
  const todoTotal = stats.todosDoneToday + stats.todosOpenToday;

  const items = [
    {
      key: "streak",
      icon: FlameIcon,
      label: "连续打卡",
      value: `${stats.currentStreak} 天`,
      hint: `最长 ${stats.longestStreak} 天`,
    },
    {
      key: "days",
      icon: CalendarCheckIcon,
      label: "累计记录",
      value: `${stats.totalDays} 天`,
      hint: "写过日志或打过卡的日子",
    },
    {
      key: "todos",
      icon: ListChecksIcon,
      label: "今日待办",
      value: `${stats.todosDoneToday}/${todoTotal}`,
      hint: todoTotal === 0 ? "还没有待办" : `未完成 ${stats.todosOpenToday} 条`,
    },
  ];

  return (
    <dl className={cn("grid gap-3 sm:grid-cols-3", className)}>
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <div
            key={item.key}
            className="glass-panel-soft rounded-[var(--radius-xl)] px-4 py-3"
          >
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Icon className="size-3.5" aria-hidden />
              {item.label}
            </dt>
            <dd className="mt-1 font-serif text-2xl font-semibold tracking-tight">{item.value}</dd>
            <p className="mt-0.5 text-[0.7rem] text-muted-foreground">{item.hint}</p>
          </div>
        );
      })}
    </dl>
  );
}
