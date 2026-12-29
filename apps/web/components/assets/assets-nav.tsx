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
      className="mt-4 grid grid-cols-6 border-b border-border sm:mt-5 sm:flex sm:gap-4 md:gap-6"
    >
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || (href !== "/assets" && pathname.startsWith(href + "/"));
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex min-h-11 flex-col items-center justify-center gap-1 rounded-t-md py-2.5 text-xs whitespace-nowrap transition-colors hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:flex-row sm:gap-2 sm:px-2.5 sm:text-sm",
              href === "/assets/tokens" && "sm:ml-auto",
              active
                ? "font-semibold text-primary after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary"
                : "font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
