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

export function JournalNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="每日记录导航" className="section-tabs">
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
            className="section-tab"
          >
            <Icon className="size-4" aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
