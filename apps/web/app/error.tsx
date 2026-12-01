"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangleIcon, RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    // 浏览器控制台留一份原始错误，方便本地排查（生产可替换为上报）
    console.error("[maple] 页面渲染失败", error);
  }, [error]);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-start px-4 py-24 sm:px-6">
      <p className="font-mono text-[0.7rem] tracking-[0.3em] text-muted-foreground uppercase">
        Error
      </p>

      <h1 className="mt-4 text-[2.8rem] leading-tight font-semibold tracking-tight text-balance sm:text-[3.6rem]">
        这一页
        <span className="glass-title">没能渲染出来</span>
      </h1>

      <p className="mt-5 max-w-xl text-[1.02rem] leading-relaxed text-muted-foreground text-pretty">
        通常是 API 暂时不可达（例如后端还没启动）。可以重试一次，或者先回首页看静态部分。
      </p>

      <div className="glass-panel mt-8 w-full p-5">
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive"
          >
            <AlertTriangleIcon className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">错误摘要</p>
            <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
              {error.message || "未知错误"}
            </p>
            {error.digest && (
              <p className="mt-1 font-mono text-[0.68rem] text-muted-foreground/80">
                digest: {error.digest}
              </p>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button onClick={reset} className="rounded-full">
            <RotateCcwIcon className="size-4" aria-hidden />
            重试
          </Button>
          <Button asChild variant="outline" className="rounded-full">
            <Link href="/">返回首页</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
