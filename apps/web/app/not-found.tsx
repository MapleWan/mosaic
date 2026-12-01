import Link from "next/link";
import { ArrowLeftIcon, CompassIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-start px-4 py-24 sm:px-6">
      <p className="font-mono text-[0.7rem] tracking-[0.3em] text-muted-foreground uppercase">
        Error 404
      </p>

      <h1 className="mt-4 text-[3.4rem] leading-none font-semibold tracking-tight text-balance sm:text-[4.5rem]">
        这里
        <span className="glass-title">什么都没有</span>
      </h1>

      <p className="mt-5 max-w-xl text-[1.02rem] leading-relaxed text-muted-foreground text-pretty">
        页面不存在，或者它是一件私密的东西 —— 对匿名访客，两者给的答复都是 404，
        不透露存在性，这是有意的。
      </p>

      <div className="glass-panel mt-8 flex w-full flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"
          >
            <CompassIcon className="size-4" />
          </span>
          <p className="text-sm leading-relaxed text-muted-foreground">
            可以回首页看看空间列表，或者用 <kbd className="rounded border border-border/70 bg-muted/60 px-1.5 py-0.5 font-mono text-[0.7rem]">⌘K</kbd>{" "}
            直接搜索。
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button asChild variant="outline" className="rounded-full">
            <Link href="/">
              <ArrowLeftIcon className="size-4" aria-hidden />
              返回首页
            </Link>
          </Button>
          <Button asChild className="rounded-full">
            <Link href="/search">搜索文章</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
