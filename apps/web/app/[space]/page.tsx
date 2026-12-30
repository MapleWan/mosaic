import { SpaceIcon } from "@/components/space-icon";
import type { Metadata } from "next";

import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight, LockIcon, PenLine, SlidersHorizontal } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { PendingDim } from "@/components/layout/nav-progress";
import { ExportPostsButton } from "@/components/post/export-posts-button";
import { PostList } from "@/components/post/post-list";
import { PostPagination } from "@/components/post/post-pagination";
import { SeriesList } from "@/components/post/series-list";
import { TagCloud } from "@/components/post/tag-cloud";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
  searchParams: Promise<{ page?: string | string[]; filter?: string }>;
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
  const { page: pageParam, filter } = await searchParams;
  const page = readPage(pageParam);

  const query: { status?: "draft"; visibility?: "private" } =
    filter === "draft" ? { status: "draft" } : filter === "private" ? { visibility: "private" } : {};
  const [spaceResult, postsResult, tagsResult, seriesResult] = await Promise.all([
    attempt(getSpace(spaceSlug)),
    attempt(getPosts(spaceSlug, { page, pageSize: PAGE_SIZE, ...query })),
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
  const selected = query.status ?? query.visibility ?? "all";
  const buildHref = (target: number, group = selected) => {
    const params = new URLSearchParams();
    if (group !== "all") params.set("filter", group);
    if (target > 1) params.set("page", String(target));
    return `/${spaceSlug}${params.size ? "?" + params : ""}`;
  };
  const tabs = [
    ["all", "全部文章"], ["draft", "草稿"], ["private", "私密"],
  ] as const;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-9 lg:px-12">
      <header className="motion-reveal">
        <div className="flex flex-wrap items-center gap-3">
          {space.icon && <SpaceIcon icon={space.icon} className="size-9" />}
          <h1 className="min-w-0 flex-1 text-2xl font-semibold tracking-tight break-words sm:text-3xl">{space.name}</h1>
          {space.visibility === "private" ? (
            <Badge variant="outline"><LockIcon />私密空间</Badge>
          ) : showMarkers && (
            <Link href={`/${spaceSlug}/public`} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">
              查看公开页 <ArrowUpRight className="size-4" />
            </Link>
          )}
          {showMarkers && <ExportPostsButton spaceId={space.id} slug={space.slug} />}
          {showMarkers && (
            <Button asChild className="hidden md:inline-flex">
              <Link href={`/${spaceSlug}/posts/new`}><PenLine />写文章</Link>
            </Button>
          )}
        </div>
        {space.description && <p className="mt-2 text-sm text-muted-foreground">{space.description}</p>}
      </header>
      <nav className="mt-5 flex items-center gap-4 border-b sm:gap-6" aria-label="文章分类">
        {tabs.slice(0,showMarkers ? 3 : 1).map(([key,label]) => (
          <Link key={key} href={buildHref(1,key)} aria-current={selected === key ? "page" : undefined}
            className="border-b-2 border-transparent py-3 text-sm text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:font-medium aria-[current=page]:text-foreground">
            {label}{selected === key && <span className="ml-1 text-xs text-muted-foreground">{formatNumber(total)}</span>}
          </Link>
        ))}
        <Popover>
          <PopoverTrigger aria-label="系列与标签" className="ml-auto flex min-h-11 items-center gap-2 px-1 text-sm text-muted-foreground hover:text-primary">
            <SlidersHorizontal className="size-4" /><span className="hidden sm:inline">系列与标签</span>
          </PopoverTrigger>
          <PopoverContent align="end" className="max-h-[65dvh] w-[min(22rem,90vw)] overflow-y-auto p-5">
            <h2 className="font-semibold">系列 · {visibleSeries.length}</h2>
            <SeriesList spaceSlug={space.slug} series={visibleSeries} />
            <h2 className="mt-3 border-t pt-4 font-semibold">标签 · {visibleTags.length}</h2>
            <TagCloud spaceSlug={space.slug} tags={visibleTags} />
          </PopoverContent>
        </Popover>
      </nav>
      <PendingDim>
        <PostList
          posts={posts}
          showMarkers={showMarkers}
          infinite={{
            path: `/spaces/${encodeURIComponent(spaceSlug)}/posts`,
            query, pageSize: PAGE_SIZE, page, totalPages,
          }}
          emptyTitle={selected === "draft" ? "还没有草稿" : selected === "private" ? "还没有私密文章" : "还没有文章"}
          emptyDescription={showMarkers ? "可以从一篇新文章开始。" : "这位作者还没有发布公开文章。"}
          emptyAction={showMarkers ? <Link href={`/${spaceSlug}/posts/new`} className="text-primary">写文章</Link> : undefined}
        />
      </PendingDim>
      <PostPagination page={page} totalPages={totalPages} buildHref={buildHref} className="mt-8" />
    </div>
  );
}
