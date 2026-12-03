"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FolderKanbanIcon, LibraryIcon, UploadIcon, UserRoundIcon } from "lucide-react";

import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/settings", label: "个人资料", icon: UserRoundIcon, exact: true },
  { href: "/settings/spaces", label: "空间管理", icon: FolderKanbanIcon, exact: false },
  { href: "/settings/series", label: "系列管理", icon: LibraryIcon, exact: false },
  { href: "/settings/import", label: "导入文章", icon: UploadIcon, exact: false },
] as const;

/** 设置区横向导航；窄屏可横向滚动，不挤压内容 */
export function SettingsNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="设置导航"
      className="glass-bar -mx-1 flex gap-1 overflow-x-auto rounded-[var(--radius-lg)] p-1"
    >
      {ITEMS.map((item) => {
        const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 rounded-[var(--radius-md)] px-3 py-2 text-sm transition-colors",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
