import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  FileTextIcon,
  LibraryIcon,
  LockIcon,
} from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { MarkdownRenderer } from "@/components/markdown/markdown-renderer";
import { OwnerActions } from "@/components/post/owner-actions";
import { imageUrl } from "@/components/post/post-card";
import { Toc, TocMobile } from "@/components/post/toc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { attempt, getPost, getSiteSettingsSafe, getSpace, getTags, getViewerSafe } from "@/lib/api/public";
import { formatDate, formatReadingTime } from "@/lib/format";
import { absoluteUrl, pageMetadata } from "@/lib/seo";
import { extractToc, readingTime } from "@/lib/toc";
import { cn } from "@/lib/utils";

type PostPageProps = {
  params: Promise<{ space: string; slug: string }>;
};

export async function generateMetadata({ params }: PostPageProps): Promise<Metadata> {
  const { space, slug } = await params;
  const [result, settings] = await Promise.all([
    attempt(getPost(space, slug)),
    getSiteSettingsSafe(),
  ]);

  if (!result.ok) {
    return { title: "文章不存在", robots: { index: false, follow: false } };
  }

  const post = result.data;
  const siteName = settings.siteTitle?.trim() || "Mosaic";
  // 私密 / 草稿：不收录、不跟随、不缓存；description 只能用 summary，
  // 绝不能在 metadata 里截取正文（那等于把未公开内容泄给爬虫）。
  const isHidden = post.visibility === "private" || post.status === "draft";
  const description = isHidden
    ? post.summary?.trim() || "这篇文章暂未公开，仅作者本人可见。"
    : post.summary?.trim() || post.contentMd.slice(0, 160);

  const baseMeta = pageMetadata({
    title: post.title,
    description,
    path: `/${space}/posts/${slug}`,
    siteName,
    type: "article",
    publishedTime: post.publishedAt,
    modifiedTime: post.updatedAt,
    noindex: isHidden,
  });
  const meta: Metadata = isHidden
    ? { ...baseMeta, robots: { index: false, follow: false, nocache: true } }
    : baseMeta;

  if (!post.coverImage) return meta;

  const image = absoluteUrl(imageUrl(post.coverImage.id));
  return {
    ...meta,
    openGraph: {
      ...meta.openGraph,
      images: [{ url: image, alt: `${post.title} 的封面` }],
    },
    twitter: {
      ...meta.twitter,
      images: [image],
    },
  };
}

export default async function PostPage({ params }: PostPageProps) {
  const { space: spaceSlug, slug } = await params;

  const viewer = await getViewerSafe();
  const [postResult, spaceResult, tagsResult] = await Promise.all([
    attempt(getPost(spaceSlug, slug)),
    attempt(getSpace(spaceSlug)),
    attempt(getTags(spaceSlug)),
  ]);

  // 匿名访问私密 / 草稿文章时 API 一律 404：这里同样当作不存在
  if (!postResult.ok) {
    if (postResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
        <PageError
          error={postResult.error}
          title="文章打不开"
          retryHref={`/${spaceSlug}/posts/${slug}`}
        />
      </div>
    );
  }

  const post = postResult.data;
  const spaceName = spaceResult.ok ? spaceResult.data.name : post.spaceName;
  const showMarkers = viewer.canEdit;
  const isDraft = post.status === "draft";

  const toc = extractToc(post.contentMd);
  const minutes = readingTime(post.contentMd);
  const hasToc = toc.length > 0;

  // 标签在 DTO 里只有名字，slug 从标签列表映射；列表失败时退化为纯展示
  const tagSlugByName = new Map(
    (tagsResult.ok ? tagsResult.data.items : []).map((tag) => [tag.name, tag.slug]),
  );

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <article>
        <header className="motion-reveal" style={{ "--motion-delay": "60ms" } as CSSProperties}>
          <div className="flex items-center justify-between gap-3">
            <Link
              href={`/${spaceSlug}`}
              className="group/back inline-flex min-w-0 items-center gap-1.5 rounded-full py-1 pr-2 text-sm text-muted-foreground transition-colors duration-[var(--motion-quick)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ArrowLeftIcon
                className="size-4 shrink-0 transition-transform duration-[var(--motion-standard)] ease-[var(--ease-maple)] group-hover/back:-translate-x-0.5"
                aria-hidden
              />
              <span className="truncate">{spaceName}</span>
            </Link>

            {showMarkers && (
              <OwnerActions
                post={{
                  id: post.id,
                  slug: post.slug,
                  spaceSlug,
                  title: post.title,
                  visibility: post.visibility,
                  status: post.status,
                }}
              />
            )}
          </div>

          <h1 className="mt-7 max-w-3xl font-serif text-[2rem] leading-[1.18] font-semibold tracking-tight text-balance sm:mt-8 sm:text-[2.5rem]">
            {post.title}
          </h1>

          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            <time dateTime={post.publishedAt ?? post.createdAt}>
              {post.publishedAt ? formatDate(post.publishedAt) : "未发布"}
            </time>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <ClockIcon className="size-3.5" aria-hidden />
              {formatReadingTime(minutes)}
            </span>

            {showMarkers && post.visibility === "private" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[0.65rem] text-amber-700 dark:text-amber-300">
                <LockIcon className="size-3" aria-hidden />
                私密
              </span>
            )}
            {showMarkers && isDraft && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[0.65rem] text-muted-foreground">
                <FileTextIcon className="size-3" aria-hidden />
                草稿
              </span>
            )}
          </div>

          {post.summary?.trim() && (
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
              {post.summary}
            </p>
          )}

          {(post.series || post.tags.length > 0) && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              {post.series && (
                <Badge asChild variant="outline" className="font-normal">
                  <Link href={`/${spaceSlug}/series/${post.series.slug}`}>
                    <LibraryIcon aria-hidden />
                    系列 · {post.series.name}
                  </Link>
                </Badge>
              )}
              {post.tags.map((name) => {
                const tagSlug = tagSlugByName.get(name);
                if (!tagSlug) {
                  return (
                    <Badge key={name} variant="secondary" className="font-normal">
                      #{name}
                    </Badge>
                  );
                }
                return (
                  <Badge key={name} asChild variant="secondary" className="font-normal">
                    <Link href={`/${spaceSlug}/tags/${tagSlug}`}>#{name}</Link>
                  </Badge>
                );
              })}
            </div>
          )}
        </header>

        {post.coverImage && (
          <div className="motion-reveal mt-8 overflow-hidden rounded-[var(--radius-xl)] border border-border/70 bg-muted" style={{ "--motion-delay": "140ms" } as CSSProperties}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageUrl(post.coverImage.id)}
              alt={`${post.title} 的封面`}
              width={post.coverImage.width}
              height={post.coverImage.height}
              className="max-h-[26rem] w-full object-cover"
              decoding="async"
            />
          </div>
        )}

        <div
          className={cn(
            "mt-8 grid grid-cols-1 gap-10",
            hasToc && "lg:grid-cols-[minmax(0,1fr)_17rem]",
          )}
        >
          <div className="min-w-0">
            <TocMobile items={toc} className="mb-6 lg:hidden" />

            <MarkdownRenderer content={post.contentMd} />

            {(post.prev || post.next) && (
              <nav
                aria-label="上一篇 / 下一篇"
                className="mt-12 grid gap-3 border-t border-border/60 pt-6 sm:grid-cols-2"
              >
                {post.prev ? (
                  <Link
                    href={`/${spaceSlug}/posts/${post.prev.slug}`}
                    className="group flex min-w-0 flex-col gap-1 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-4 py-3 transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)] hover:-translate-y-0.5 hover:border-primary/35 hover:bg-accent/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <ChevronLeftIcon className="size-3.5 transition-transform duration-[var(--motion-standard)] group-hover:-translate-x-0.5" aria-hidden />
                      上一篇
                    </span>
                    <span className="truncate font-serif text-sm font-medium group-hover:text-primary">
                      {post.prev.title}
                    </span>
                  </Link>
                ) : (
                  <span aria-hidden className="hidden sm:block" />
                )}

                {post.next && (
                  <Link
                    href={`/${spaceSlug}/posts/${post.next.slug}`}
                    className="group flex min-w-0 flex-col gap-1 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-4 py-3 text-end transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)] hover:-translate-y-0.5 hover:border-primary/35 hover:bg-accent/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="inline-flex items-center justify-end gap-1 text-xs text-muted-foreground">
                      下一篇
                      <ChevronRightIcon className="size-3.5 transition-transform duration-[var(--motion-standard)] group-hover:translate-x-0.5" aria-hidden />
                    </span>
                    <span className="truncate font-serif text-sm font-medium group-hover:text-primary">
                      {post.next.title}
                    </span>
                  </Link>
                )}
              </nav>
            )}

            <div className="mt-10 border-t border-border/60 pt-5">
              <Button asChild variant="ghost" size="sm" className="-ml-2.5 rounded-full text-muted-foreground">
                <Link href={`/${spaceSlug}`}>
                  <ArrowLeftIcon className="size-3.5" aria-hidden />
                  返回{spaceName}
                </Link>
              </Button>
            </div>
          </div>

          {hasToc && (
            <aside className="hidden lg:block" aria-label="文章目录侧栏">
              <Toc items={toc} />
            </aside>
          )}
        </div>
      </article>
    </div>
  );
}
