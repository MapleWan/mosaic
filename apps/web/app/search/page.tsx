import type { Metadata } from "next";
import Link from "next/link";
import { ClockIcon, SearchIcon } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { PendingDim } from "@/components/layout/nav-progress";
import { EmptyState } from "@/components/post/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { attempt, getSiteSettingsSafe, search as searchPosts } from "@/lib/api/public";
import { formatDate } from "@/lib/format";
import { pageMetadata } from "@/lib/seo";

type SearchPageProps = {
  searchParams: Promise<{ q?: string | string[] }>;
};

function readQuery(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw ?? "").trim().slice(0, 200);
}

/**
 * highlight 来自 API，约定已转义、只含 <mark>。这里再做一层防御：
 * 除 <mark> / </mark> 之外的标签一律剥掉，避免上游变动引入注入面。
 */
function sanitizeHighlight(html: string): string {
  return html
    .replace(/<mark>/gi, "\u0000")
    .replace(/<\/mark>/gi, "\u0001")
    .replace(/<[^>]*>/g, "")
    .replace(/\u0000/g, "<mark>")
    .replace(/\u0001/g, "</mark>");
}

export async function generateMetadata({ searchParams }: SearchPageProps): Promise<Metadata> {
  const { q } = await searchParams;
  const query = readQuery(q);
  const settings = await getSiteSettingsSafe();

  return pageMetadata({
    title: query ? `搜索：${query}` : "搜索",
    description: query
      ? `在 ${settings.siteTitle?.trim() || "Mosaic"} 中搜索「${query}」的结果。`
      : "站内全文搜索：标题、正文与标签。",
    path: query ? `/search?q=${encodeURIComponent(query)}` : "/search",
    siteName: settings.siteTitle?.trim() || "Mosaic",
    noindex: true,
  });
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const { q } = await searchParams;
  const query = readQuery(q);
  const result = query ? await attempt(searchPosts(query)) : null;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <header>
        <p className="flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
          <SearchIcon className="size-3.5" aria-hidden />
          Search
        </p>
        <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight sm:text-[2.6rem]">
          搜索
        </h1>

        <form action="/search" method="get" role="search" className="mt-6 flex max-w-xl items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              name="q"
              defaultValue={query}
              aria-label="搜索关键词"
              placeholder="搜索标题、正文与标签…"
              className="h-11 rounded-full border-border/70 bg-card/60 pl-10 text-[0.95rem]"
            />
          </div>
          <Button type="submit" className="h-11 shrink-0 rounded-full px-6">
            搜索
          </Button>
        </form>
      </header>

      {!query ? (
        <EmptyState
          className="mt-10"
          icon={<SearchIcon className="size-5" />}
          title="输入关键词开始搜索"
          description="支持中文与英文，标题、摘要、正文与标签都会参与匹配。也可以按 ⌘K / Ctrl+K 从任何页面唤起搜索。"
        />
      ) : result && !result.ok ? (
        <div className="mt-10">
          <PageError
            error={result.error}
            title="搜索暂时不可用"
            description={
              result.error.status === 404
                ? "搜索接口还没有就绪，稍后再试。"
                : result.error.code === "NETWORK_ERROR"
                  ? "无法连接后端 API，请确认 API 已启动后再试。"
                  : result.error.message
            }
            retryHref={`/search?q=${encodeURIComponent(query)}`}
          />
        </div>
      ) : result && result.ok ? (
        <section aria-label="搜索结果" className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
            <p className="text-sm text-muted-foreground">
              「<span className="font-medium text-foreground">{query}</span>」共{" "}
              <span className="font-mono text-foreground tabular-nums">{result.data.total}</span> 条结果
            </p>
            <p className="inline-flex items-center gap-1 font-mono text-[0.7rem] text-muted-foreground tabular-nums">
              <ClockIcon className="size-3.5" aria-hidden />
              {Math.max(0, Math.round(result.data.tookMs))} ms
            </p>
          </div>

          {result.data.items.length === 0 ? (
            <EmptyState
              className="mt-8"
              icon={<SearchIcon className="size-5" />}
              title="没有找到匹配的文章"
              description="换个关键词试试：更短的核心词，或者英文原词。"
              action={
                <Button asChild variant="outline" className="rounded-full">
                  <Link href="/">回到首页</Link>
                </Button>
              }
            />
          ) : (
            <PendingDim>
              <ul className="mt-2 flex flex-col divide-y divide-border/60">
                {result.data.items.map((item) => (
                  <li key={item.id} className="min-w-0 py-5">
                    <Link
                      href={item.url.startsWith("/") ? item.url : `/${item.url}`}
                      className="group flex min-w-0 flex-col gap-1.5 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-serif text-[1.1rem] leading-snug font-semibold tracking-tight group-hover:text-primary">
                          {item.title}
                        </span>
                        <Badge variant="outline" className="font-normal">
                          {item.spaceName}
                        </Badge>
                        {item.publishedAt && (
                          <time
                            dateTime={item.publishedAt}
                            className="font-mono text-[0.7rem] text-muted-foreground tabular-nums"
                          >
                            {formatDate(item.publishedAt)}
                          </time>
                        )}
                      </span>
                      <span
                        className="line-clamp-2 text-sm leading-relaxed text-muted-foreground [&_mark]:rounded-sm [&_mark]:bg-primary/15 [&_mark]:px-0.5 [&_mark]:text-foreground"
                        // API 已对 highlight 做 HTML 转义，只保留 <mark>；sanitizeHighlight 再兜一层
                        dangerouslySetInnerHTML={{ __html: sanitizeHighlight(item.highlight) }}
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            </PendingDim>
          )}
        </section>
      ) : null}
    </div>
  );
}
