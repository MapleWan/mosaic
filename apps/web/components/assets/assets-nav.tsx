"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BrainIcon,
  FolderGit2Icon,
  InboxIcon,
  KeyRoundIcon,
  ScrollTextIcon,
  WrenchIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/assets", label: "收件箱", icon: InboxIcon },
  { href: "/assets/memories", label: "记忆", icon: BrainIcon },
  { href: "/assets/rules", label: "规则", icon: ScrollTextIcon },
  { href: "/assets/skills", label: "技能", icon: WrenchIcon },
  { href: "/assets/tokens", label: "令牌", icon: KeyRoundIcon },
  { href: "/assets/projects", label: "项目", icon: FolderGit2Icon },
] as const;

export function AssetsNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="资产导航"
      className="section-tabs mt-4 sm:mt-5"
    >
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || (href !== "/assets" && pathname.startsWith(href + "/"));
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn("section-tab", href === "/assets/tokens" && "sm:ml-auto")}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
