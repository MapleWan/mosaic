"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AnchorIcon,
  BrainIcon,
  InboxIcon,
  KeyRoundIcon,
  ScrollTextIcon,
  WrenchIcon,
} from "lucide-react";

const ITEMS = [
  { href: "/assets", label: "收件箱", icon: InboxIcon, exact: true },
  { href: "/assets/memories", label: "记忆", icon: BrainIcon, exact: false },
  { href: "/assets/rules", label: "规则", icon: ScrollTextIcon, exact: false },
  { href: "/assets/skills", label: "技能", icon: WrenchIcon, exact: false },
  { href: "/assets/tokens", label: "令牌", icon: KeyRoundIcon, exact: false },
  { href: "/assets/projects", label: "项目", icon: AnchorIcon, exact: false },
] as const;

/**
 * 资产中枢内部子导航：六个页签复用主导航同款凹槽分段控件（glass-bar-inline + bar-pill），
 * 与各列表页顶部的 AssetsHeader 搭配使用（页头不内嵌导航，导航独立一行便于窄屏横滚）。
 *
 * exact=true 的「收件箱」只在 `/assets` 命中，避免子路由把它一起点亮；
 * 「技能」的子路由 /assets/skills/:id 是全页编辑器，startsWith 命中让页签保持点亮。
 */
export function AssetsNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="资产中枢子导航"
      className="glass-bar-inline flex gap-1 overflow-x-auto p-1.5"
    >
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
            className="bar-pill px-2.5 text-xs sm:px-3.5 sm:text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Icon className="size-3.5 sm:size-4" aria-hidden />
            <span className="hidden sm:inline">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
