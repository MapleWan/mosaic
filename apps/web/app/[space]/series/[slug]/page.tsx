import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  LibraryIcon,
  LockIcon,
} from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { Badge } from "@/components/ui/badge";
import {
  attempt,
  getSeriesDetail,
  getSiteSettingsSafe,
  getSpace,
  getViewerSafe,
} from "@/lib/api/public";
import { formatPostDate, formatNumber } from "@/lib/format";
import { pageMetadata } from "@/lib/seo";

type SeriesPageProps = {
  params: Promise<{ space: string; slug: string }>;
};

export async function generateMetadata({ params }: SeriesPageProps): Promise<Metadata> {
  const { space, slug } = await params;
  const [result, settings] = await Promise.all([
    attempt(getSeriesDetail(space, slug)),
    getSiteSettingsSafe(),
  ]);

  if (!result.ok) {
    return { title: "系列不存在", robots: { index: false, follow: false } };
  }

  return pageMetadata({
    title: result.data.series.name,
    description:
      result.data.series.description || `系列《${result.data.series.name}》的全部文章。`,
    path: `/${space}/series/${slug}`,
    siteName: settings.siteTitle?.trim() || "Mosaic",
  });
}

export default async function SeriesPage({ params }: SeriesPageProps) {
  const { space: spaceSlug, slug } = await params;

  const viewer = await getViewerSafe();
  const [detailResult, spaceResult] = await Promise.all([
    attempt(getSeriesDetail(spaceSlug, slug)),
    attempt(getSpace(spaceSlug)),
  ]);

  if (!detailResult.ok) {
    if (detailResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
        <PageError
          error={detailResult.error}
          title="系列打不开"
          retryHref={`/${spaceSlug}/series/${slug}`}
        />
      </div>
    );
  }

  const { series, posts } = detailResult.data;
  const spaceName = spaceResult.ok ? spaceResult.data.name : spaceSlug;
  const showMarkers = viewer.canEdit;
  const total = posts.length;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <Link
        href={`/${spaceSlug}`}
        className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChevronLeftIcon className="size-3.5" aria-hidden />
        {spaceName}
      </Link>

      <header className="glass-panel mt-4 p-6 sm:p-8">
        <p className="flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
          <LibraryIcon className="size-3.5" aria-hidden />
          Series
        </p>
        <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
          {series.name}
        </h1>
        {series.description?.trim() && (
          <p className="mt-3 max-w-2xl text-[0.98rem] leading-relaxed text-muted-foreground text-pretty">
            {series.description}
          </p>
        )}
        <p className="mt-3 text-sm text-muted-foreground">
          共 <span className="font-mono text-foreground tabular-nums">{formatNumber(total)}</span>{" "}
          篇 · 按序号阅读
        </p>
      </header>

      {total === 0 ? (
        <div className="mt-8 rounded-[var(--radius-xl)] border border-dashed border-border/80 bg-card/40 px-6 py-14 text-center">
          <p className="font-serif text-base font-medium tracking-tight">这个系列还没有文章</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {showMarkers ? "在编辑文章时把文章加入本系列即可。" : "等站长更新后再来看看。"}
          </p>
        </div>
      ) : (
        <ol className="mt-8 flex flex-col gap-3" aria-label={`系列《${series.name}》文章列表`}>
          {posts.map((post, index) => {
            const position = index + 1;
            // 序号优先用作者为系列指定的 order（可能不连续），无则回退到列表位置
            const order = post.series?.order ?? position;
            return (
              <li key={post.id} className="min-w-0">
                <Link
                  href={`/${spaceSlug}/posts/${post.slug}`}
                  className="group flex min-w-0 items-start gap-4 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-4 py-4 transition-colors hover:border-primary/35 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none sm:px-5"
                >
                  <span
                    aria-hidden
                    className="mt-0.5 w-8 shrink-0 font-mono text-xl leading-none text-muted-foreground/70 tabular-nums transition-colors group-hover:text-primary"
                  >
                    {String(order).padStart(2, "0")}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className="font-serif text-[1.05rem] leading-snug font-semibold tracking-tight text-balance group-hover:text-primary">
                        {post.title}
                      </span>
                      {showMarkers && post.visibility === "private" && (
                        <Badge variant="outline" className="gap-1 font-normal">
                          <LockIcon aria-hidden />
                          私密
                        </Badge>
                      )}
                      {showMarkers && post.status === "draft" && (
                        <Badge variant="outline" className="gap-1 font-normal">
                          <FileTextIcon aria-hidden />
                          草稿
                        </Badge>
                      )}
                    </span>

                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <time dateTime={post.publishedAt ?? post.createdAt}>
                        {formatPostDate(post)}
                      </time>
                      <span aria-hidden>·</span>
                      <span className="font-mono tabular-nums">第 {order} 篇</span>
                      {post.tags.length > 0 && (
                        <>
                          <span aria-hidden>·</span>
                          <span className="truncate">#{post.tags.slice(0, 3).join(" #")}</span>
                        </>
                      )}
                    </span>

                    {post.summary?.trim() && (
                      <span className="mt-1.5 line-clamp-2 block text-sm leading-relaxed text-muted-foreground">
                        {post.summary}
                      </span>
                    )}
                  </span>

                  <ChevronRightIcon
                    aria-hidden
                    className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                  />
                </Link>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-10 border-t border-border/60 pt-6">
        <Link
          href={`/${spaceSlug}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/50 px-4 py-2 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
        >
          <ChevronLeftIcon className="size-4" aria-hidden />
          返回空间 · {spaceName}
        </Link>
      </div>
    </div>
  );
}
