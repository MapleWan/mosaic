import Link from "next/link";
import { CircleAlertIcon, HomeIcon, RefreshCwIcon, SearchIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ApiError } from "@/lib/api/server";

/**
 * 可读错误块：API 不可达或返回非 404 错误时使用，避免白屏。
 * 文案区分「连不上 API」「接口暂不可用」「服务端错误」三类，并给出下一步动作。
 */
const HINTS: Record<string, string> = {
  NETWORK_ERROR:
    "无法连接后端 API。本地开发请确认 API 已启动（默认 3001 端口，可用 API_INTERNAL_URL 指向其他端口）。",
  UNKNOWN: "接口返回了非预期的错误，可能该功能尚未上线。",
  INTERNAL_ERROR: "服务端处理时出了问题，稍后再试通常能恢复。",
  UNAUTHORIZED: "这个操作需要登录。",
  FORBIDDEN: "当前身份没有访问权限。",
  RATE_LIMITED: "请求过于频繁，请稍等片刻再试。",
};

type PageErrorProps = {
  error?: ApiError;
  title?: string;
  description?: string;
  /** 重试目标，默认刷新当前页（服务端组件只能是链接） */
  retryHref?: string;
  className?: string;
};

export function PageError({ error, title, description, retryHref, className }: PageErrorProps) {
  const hint =
    description ?? (error ? (HINTS[String(error.code)] ?? error.message) : "未知错误");

  return (
    <div
      role="alert"
      className={cn(
        "glass-panel mx-auto w-full max-w-2xl border-destructive/25 p-6 sm:p-8",
        className,
      )}
    >
      <div className="flex items-start gap-4">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive"
        >
          <CircleAlertIcon className="size-5" />
        </span>

        <div className="min-w-0 flex-1">
          <h1 className="font-serif text-xl font-semibold tracking-tight text-balance">
            {title ?? "这页暂时打不开"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground text-pretty">{hint}</p>

          {error && (
            <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[0.7rem] text-muted-foreground/80">
              <span>status {error.status}</span>
              <span aria-hidden>·</span>
              <span>{String(error.code)}</span>
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" className="rounded-full">
              <Link href={retryHref ?? "/"}>
                <HomeIcon className="size-4" aria-hidden />
                返回首页
              </Link>
            </Button>
            <Button asChild variant="ghost" className="rounded-full">
              <Link href="/search">
                <SearchIcon className="size-4" aria-hidden />
                搜索文章
              </Link>
            </Button>
            {retryHref && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <RefreshCwIcon className="size-3.5" aria-hidden />
                或刷新页面重试
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
