import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon, HashIcon, InboxIcon } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { PendingDim } from "@/components/layout/nav-progress";
import { PostList } from "@/components/post/post-list";
import { PostPagination } from "@/components/post/post-pagination";
import { Button } from "@/components/ui/button";
import {
  attempt,
  getPosts,
  getSiteSettingsSafe,
  getSpace,
  getTags,
} from "@/lib/api/public";
import { formatNumber } from "@/lib/format";
import { pageMetadata } from "@/lib/seo";

const PAGE_SIZE = 8;

type TagPageProps = {
  params: Promise<{ space: string; tag: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

function readPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export async function generateMetadata({ params }: TagPageProps): Promise<Metadata> {
  const { space, tag } = await params;
  const [spaceResult, tagsResult, settings] = await Promise.all([
    attempt(getSpace(space)),
    attempt(getTags(space)),
    getSiteSettingsSafe(),
  ]);

  if (!spaceResult.ok) {
    return { title: "标签不存在", robots: { index: false, follow: false } };
  }

  const tagName = tagsResult.ok
    ? (tagsResult.data.items.find((item) => item.slug === tag)?.name ?? tag)
    : tag;

  return pageMetadata({
    title: `#${tagName}`,
    description: `${spaceResult.data.name} 中标签为「${tagName}」的文章。`,
    path: `/${space}/tags/${tag}`,
    siteName: settings.siteTitle?.trim() || "Mosaic",
  });
}

export default async function TagPage({ params, searchParams }: TagPageProps) {
  const { space: spaceSlug, tag } = await params;
  const { page: pageParam } = await searchParams;
  const page = readPage(pageParam);

  const [spaceResult, tagsResult, postsResult] = await Promise.all([
    attempt(getSpace(spaceSlug)),
    attempt(getTags(spaceSlug)),
    attempt(getPosts(spaceSlug, { page, pageSize: PAGE_SIZE, tagSlug: tag })),
  ]);

  if (!spaceResult.ok) {
    if (spaceResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError error={spaceResult.error} title="空间打不开" retryHref={`/${spaceSlug}`} />
      </div>
    );
  }

  const tagInfo = tagsResult.ok
    ? tagsResult.data.items.find((item) => item.slug === tag)
    : undefined;
  // 标签不存在，或该标签下没有任何"当前访问者可见"的文章（仅挂在私密/草稿文章上）
  // → 统一 404，避免匿名访客从标签页窥见私有内容的标签名。
  if (!postsResult.ok) {
    if (postsResult.error.isNotFound || (tagsResult.ok && tagInfo === undefined)) notFound();
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError
          error={postsResult.error}
          title="标签文章取不到"
          retryHref={`/${spaceSlug}/tags/${tag}`}
        />
      </div>
    );
  }

  if (tagInfo !== undefined && tagInfo.postCount === 0) notFound();

  const space = spaceResult.data;
  const tagName = tagInfo?.name ?? tag;
  const { items: posts, total, totalPages } = postsResult.data;
  const showMarkers = space.canManage;

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (target > 1) query.set("page", String(target));
    const qs = query.toString();
    return `/${spaceSlug}/tags/${tag}${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="mx-auto w-full max-w-page px-4 py-10 sm:px-6 sm:py-14">
      <Link
        href={`/${spaceSlug}`}
        className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChevronLeftIcon className="size-3.5" aria-hidden />
        {space.name}
      </Link>

      <header className="glass-panel mt-4 p-6 sm:p-8">
        <p className="flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
          <HashIcon className="size-3.5" aria-hidden />
          Tag
        </p>
        <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
          {tagName}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          共{" "}
          <span className="font-mono text-foreground tabular-nums">{formatNumber(total)}</span>{" "}
          篇文章
        </p>
      </header>

      <section aria-label="标签文章" className="mt-8">
        <PendingDim>
          <PostList
            posts={posts}
            showMarkers={showMarkers}
            columns={3}
            infinite={{
              path: `/spaces/${encodeURIComponent(spaceSlug)}/posts`,
              query: { tagSlug: tag },
              pageSize: PAGE_SIZE,
              page,
              totalPages,
            }}
            emptyTitle="这个标签下还没有文章"
            emptyDescription={showMarkers ? "给文章打上这个标签后就会出现在这里。" : "换个标签看看，或回到空间浏览最新文章。"}
            emptyAction={
              <Button asChild variant="outline" className="rounded-full">
                <Link href={`/${spaceSlug}`}>
                  <InboxIcon className="size-4" aria-hidden />
                  回到空间
                </Link>
              </Button>
            }
          />
        </PendingDim>

        <PostPagination page={page} totalPages={totalPages} buildHref={buildHref} className="mt-8" />
      </section>
    </div>
  );
}
