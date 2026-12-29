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

export function SettingsNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="设置导航" className="section-tabs">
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
