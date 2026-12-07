import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HashIcon, LibraryIcon, LockIcon } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { PendingDim } from "@/components/layout/nav-progress";
import { PostList } from "@/components/post/post-list";
import { PostPagination } from "@/components/post/post-pagination";
import { SeriesList } from "@/components/post/series-list";
import { TagCloud } from "@/components/post/tag-cloud";
import { Badge } from "@/components/ui/badge";
import {
  attempt,
  getPosts,
  getSeries,
  getSiteSettingsSafe,
  getSpace,
  getTags,
} from "@/lib/api/public";
import { formatNumber } from "@/lib/format";
import { pageMetadata } from "@/lib/seo";

const PAGE_SIZE = 8;

type SpacePageProps = {
  params: Promise<{ space: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

function readPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export async function generateMetadata({ params }: SpacePageProps): Promise<Metadata> {
  const { space } = await params;
  const [result, settings] = await Promise.all([attempt(getSpace(space)), getSiteSettingsSafe()]);

  if (!result.ok) {
    return { title: "空间不存在", robots: { index: false, follow: false } };
  }

  return pageMetadata({
    title: result.data.name,
    description: result.data.description,
    path: `/${space}`,
    siteName: settings.siteTitle?.trim() || "Mosaic",
  });
}

export default async function SpacePage({ params, searchParams }: SpacePageProps) {
  const { space: spaceSlug } = await params;
  const { page: pageParam } = await searchParams;
  const page = readPage(pageParam);

  const [spaceResult, postsResult, tagsResult, seriesResult] = await Promise.all([
    attempt(getSpace(spaceSlug)),
    attempt(getPosts(spaceSlug, { page, pageSize: PAGE_SIZE })),
    attempt(getTags(spaceSlug)),
    attempt(getSeries(spaceSlug)),
  ]);

  if (!spaceResult.ok) {
    if (spaceResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError error={spaceResult.error} title="空间打不开" retryHref={`/${spaceSlug}`} />
      </div>
    );
  }

  if (!postsResult.ok) {
    if (postsResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError error={postsResult.error} title="文章列表取不到" retryHref={`/${spaceSlug}`} />
      </div>
    );
  }

  const space = spaceResult.data;
  const { items: posts, total, totalPages } = postsResult.data;
  const tags = tagsResult.ok ? tagsResult.data.items : [];
  const series = seriesResult.ok ? seriesResult.data : [];
  // 私密 / 草稿标记只对空间 owner 展示
  const showMarkers = space.canManage;

  // 只统计/展示当前访问者可见文章关联的标签与系列（postCount 已按可见性过滤），
  // 避免匿名访客从计数与导航里推断出私密/草稿内容。
  const visibleTags = tags.filter((tag) => tag.postCount > 0);
  const visibleSeries = series.filter((item) => item.postCount > 0);
  const tagCount = tagsResult.ok ? visibleTags.length : (space.tagCount ?? 0);
  const seriesCount = seriesResult.ok ? visibleSeries.length : (space.seriesCount ?? 0);

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (target > 1) query.set("page", String(target));
    const qs = query.toString();
    return `/${spaceSlug}${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="mx-auto w-full max-w-page px-4 pb-10 pt-6 sm:px-6 sm:pb-14 sm:pt-8">
      <header className="motion-reveal border-b border-border/60 pb-8" style={{ "--motion-delay": "40ms" } as CSSProperties}>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-serif text-[1.8rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.15rem]">
            {space.name}
          </h1>
          {space.visibility === "private" && (
            <Badge variant="outline" className="gap-1 font-normal">
              <LockIcon className="size-3" aria-hidden />
              私密空间
            </Badge>
          )}
        </div>

        <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
          {space.description?.trim() || "这个空间还没有写描述。"}
        </p>

        <dl className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">文章</dt>
            <dd className="font-mono text-sm font-medium tabular-nums">
              {formatNumber(space.postCount ?? total)}
            </dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">标签</dt>
            <dd className="font-mono text-sm font-medium tabular-nums">
              {formatNumber(tagCount)}
            </dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">系列</dt>
            <dd className="font-mono text-sm font-medium tabular-nums">
              {formatNumber(seriesCount)}
            </dd>
          </div>
        </dl>
      </header>

      <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <section aria-labelledby="latest-posts" className="motion-reveal min-w-0" style={{ "--motion-delay": "150ms" } as CSSProperties}>
          <div className="mb-4 flex items-baseline justify-between gap-3">
            <h2
              id="latest-posts"
              className="font-serif text-lg font-medium tracking-tight"
            >
              最新文章
            </h2>
            <p className="text-xs text-muted-foreground tabular-nums">
              共 {formatNumber(total)} 篇
            </p>
          </div>

          <PendingDim>
            <PostList
              posts={posts}
              showMarkers={showMarkers}
              columns={3}
              infinite={{
                path: `/spaces/${encodeURIComponent(spaceSlug)}/posts`,
                pageSize: PAGE_SIZE,
                page,
                totalPages,
              }}
              emptyTitle={showMarkers ? "这个空间还没有文章" : "还没有公开文章"}
              emptyDescription={
                showMarkers
                  ? "从「写文章」开始，第一篇可以先存成草稿。"
                  : "这位作者还没有发布公开文章，晚些时候再来看看。"
              }
            />
          </PendingDim>

          <PostPagination
            page={page}
            totalPages={totalPages}
            buildHref={buildHref}
            className="mt-8"
          />
        </section>

        <aside aria-label="空间导航" className="motion-reveal flex min-w-0 flex-col gap-6" style={{ "--motion-delay": "220ms" } as CSSProperties}>
          <section aria-labelledby="space-tags" className="glass-panel p-5">
            <h2
              id="space-tags"
              className="mb-3 flex items-center gap-2 font-serif text-sm font-medium tracking-tight"
            >
              <HashIcon className="size-4 text-muted-foreground" aria-hidden />
              标签
            </h2>
            <TagCloud spaceSlug={space.slug} tags={tags} />
          </section>

          <section aria-labelledby="space-series" className="glass-panel p-5">
            <h2
              id="space-series"
              className="mb-3 flex items-center gap-2 font-serif text-sm font-medium tracking-tight"
            >
              <LibraryIcon className="size-4 text-muted-foreground" aria-hidden />
              系列
            </h2>
            <SeriesList spaceSlug={space.slug} series={visibleSeries} />
          </section>
        </aside>
      </div>
    </div>
  );
}
