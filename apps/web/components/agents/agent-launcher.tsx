"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ExternalLinkIcon, SparklesIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * 懒加载对话内核：浮层是全站挂载的，不能因为右下角一个按钮就把 MarkdownHooks、
 * shiki 与 SSE 解析一起拖进每一页的首屏 chunk。点开才加载，关闭即卸载（卸载会断流）。
 */
const AgentChat = dynamic(
  () => import("./agent-chat").then((module) => module.AgentChat),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-1 flex-col gap-3 p-4" aria-hidden>
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    ),
  },
);

/**
 * 全站右下角浮层：不做成第二个聊天页，只做「随手问一句」。
 *
 * 与 `/agents` 共用 AgentChat，会话同样落库，因此这里问完可以在完整页面里接着聊。
 * 只在登录且站点开关打开时由 app/layout.tsx 渲染。
 */
export function AgentLauncher() {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();

  // 已经在完整工作台里了，不再挂一个跳到自己的按钮
  if (pathname === "/agents" || pathname.startsWith("/agents/")) return null;

  return (
    <>
      <Button
        type="button"
        size="icon"
        aria-label="问智能体"
        title="问智能体"
        onClick={() => setOpen(true)}
        className={cn(
          "fixed right-4 bottom-5 z-30 size-11 rounded-full border border-border/70 bg-card/85 shadow-md backdrop-blur-md sm:right-6",
          "transition-transform duration-[var(--motion-quick)] ease-[var(--ease-maple)] hover:-translate-y-0.5",
        )}
      >
        <SparklesIcon className="size-5 text-primary" aria-hidden />
      </Button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="w-full gap-0 p-0 data-[side=right]:sm:max-w-[26rem]"
        >
          <SheetHeader className="border-b border-border/60 pr-14">
            <SheetTitle className="flex items-center gap-1.5">
              <SparklesIcon className="size-4 text-primary" aria-hidden />
              问智能体
            </SheetTitle>
            <SheetDescription className="text-xs">
              随手问一句，只读你自己的内容。
              <Link
                href="/agents"
                onClick={() => setOpen(false)}
                className="ml-2 inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
              >
                <ExternalLinkIcon className="size-3" aria-hidden />
                在完整页面打开
              </Link>
            </SheetDescription>
          </SheetHeader>

          {open && (
            // 关掉就整块卸载：AgentChat 的清理函数会 abort，服务端把这一轮记成 cancelled
            <AgentChat variant="compact" className="min-h-0 flex-1" />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
