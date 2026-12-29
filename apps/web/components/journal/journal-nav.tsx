"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarRangeIcon, LayoutDashboardIcon, ListChecksIcon, NotebookPenIcon, StickyNoteIcon } from "lucide-react";

const ITEMS = [
  { href: "/journal", label: "总览", icon: LayoutDashboardIcon, exact: true },
  { href: "/journal/log", label: "工作日志", icon: NotebookPenIcon, exact: false },
  { href: "/journal/todos", label: "今日待办", icon: ListChecksIcon, exact: false },
  { href: "/journal/notes", label: "便笺", icon: StickyNoteIcon, exact: false },
  { href: "/journal/review", label: "复盘", icon: CalendarRangeIcon, exact: false },
] as const;

/**
 * 每日记录区横向导航：总览 / 工作日志 / 今日待办 / 便笺 / 复盘。
 *
 * 各页签使用独立路由（页签状态写进 URL，刷新与分享都能停在同一个页签）；
 * 外框与胶囊样式由 .glass-bar-inline / .bar-pill 提供，这里只负责顺序与当前项判定。
 *
 * sm 以下只留图标，避免页签在手机上需要横滚
 * （aria-label + title 兼顾读屏与悬停）。
 */
export function JournalNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="每日记录导航" className="glass-bar-inline flex gap-1 overflow-x-auto p-1.5">
      {ITEMS.map((item) => {
        const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-label={item.label}
            title={item.label}
            aria-current={active ? "page" : undefined}
            data-active={active || undefined}
            className="bar-pill px-2.5 sm:px-3.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Icon className="size-4" aria-hidden />
            <span className="hidden sm:inline">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
