"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FolderKanbanIcon, LibraryIcon, SparklesIcon, UploadIcon, UserRoundIcon } from "lucide-react";

const ITEMS = [
  { href: "/settings", label: "个人资料", icon: UserRoundIcon, exact: true },
  { href: "/settings/spaces", label: "空间管理", icon: FolderKanbanIcon, exact: false },
  { href: "/settings/series", label: "系列管理", icon: LibraryIcon, exact: false },
  { href: "/settings/ai", label: "AI 模型", icon: SparklesIcon, exact: false },
  { href: "/settings/import", label: "导入文章", icon: UploadIcon, exact: false },
] as const;

/**
 * 设置区横向导航；窄屏可横向滚动，不挤压内容。
 * 外框与胶囊的样式由 .glass-bar-inline / .bar-pill 提供（和导入步骤条共用），
 * 这里只负责滚动容器、页签顺序与当前项判定。
 *
 * sm 以下只留图标：手机上一行塞不下五个中文页签，横排要靠滚动才看全，
 * 不如只留图标（aria-label + title 兼顾读屏与悬停），点开就知道是哪一项。
 */
export function SettingsNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="设置导航" className="glass-bar-inline flex gap-1 overflow-x-auto p-1.5">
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
