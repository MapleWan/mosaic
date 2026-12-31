import { SpaceIcon } from "@/components/space-icon";
import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeftIcon,
  BoxesIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  FileTextIcon,
  LibraryIcon,
  LockIcon,
  UserRoundIcon,
} from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { MarkdownRenderer } from "@/components/markdown/markdown-renderer";
import { ReferencePanel } from "@/components/knowledge/reference-panel";
import { OwnerActions } from "@/components/post/owner-actions";
import { PostViewCount } from "@/components/post/post-view-count";
import { imageUrl } from "@/components/post/post-card";
import { ReadingLayout } from "@/components/post/toc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { attempt, getPost, getSiteSettingsSafe, getSpace, getTags } from "@/lib/api/public";
import { formatDate, formatReadingTime } from "@/lib/format";
import { absoluteUrl, pageMetadata } from "@/lib/seo";
import { SITE_HOME_HREF } from "@/lib/site-home";
import { extractToc, readingTime } from "@/lib/toc";

type PostPageProps = {
  params: Promise<{ space: string; slug: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: PostPageProps): Promise<Metadata> {
  const { space, slug } = await params;
  const preview = (await searchParams).from === "public";
  const [result, settings] = await Promise.all([
    attempt(getPost(space, slug, preview)),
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

export default async function PostPage({ params, searchParams }: PostPageProps) {
  const { space: spaceSlug, slug } = await params;
  // 来源上下文：从站点主页 feed 点进来时带 ?from=home，返回默认回站点主页；
  // 直接进入 / 搜索 / 空间页进来时无参数，保持「返回空间」原语义。
  const { from: fromParam } = await searchParams;
  const fromHome = (Array.isArray(fromParam) ? fromParam[0] : fromParam) === "home";
  // 回站点主页必须带 ?view=site：根路径会按「首页默认打开的页面」重定向到默认空间 / 每日记录
  const preview = fromParam === "public";
  const backHref = fromHome ? SITE_HOME_HREF : preview ? `/${spaceSlug}/public` : `/${spaceSlug}`;
  const backSuffix = fromHome ? "?from=home" : preview ? "?from=public" : "";

  const [postResult, spaceResult, tagsResult] = await Promise.all([
    attempt(getPost(spaceSlug, slug, preview)),
    attempt(getSpace(spaceSlug)),
    attempt(getTags(spaceSlug)),
  ]);

  // 匿名访问私密 / 草稿文章时 API 一律 404：这里同样当作不存在
  if (!postResult.ok) {
    if (postResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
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
  // 文章级操作与私密 / 草稿标记只对空间 owner 展示
  const showMarkers = post.canManage === true;
  const isDraft = post.status === "draft";
  // 空间闸门：私密空间内的公开文章对访客同样 404，owner 视角需要标出来
  const spaceVisibility = spaceResult.ok ? spaceResult.data.visibility : undefined;
  const spaceIsPrivate = spaceVisibility === "private";
  const dormantPublic = showMarkers && post.visibility === "public" && spaceIsPrivate;

  const toc = extractToc(post.contentMd);
  const minutes = readingTime(post.contentMd);

  // 标签在 DTO 里只有名字，slug 从标签列表映射；列表失败时退化为纯展示
  const tagSlugByName = new Map(
    (tagsResult.ok ? tagsResult.data.items : []).map((tag) => [tag.name, tag.slug]),
  );

  return (
    <ReadingLayout
      items={toc}
      toolbar={
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <Link
            href={backHref}
            className="group/back inline-flex min-w-0 items-center gap-1.5 rounded-full py-1 pr-2 text-[0.82rem] font-medium tracking-wide text-muted-foreground transition-colors duration-[var(--motion-quick)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ArrowLeftIcon
              className="size-4 shrink-0 transition-transform duration-[var(--motion-standard)] ease-[var(--ease-maple)] group-hover/back:-translate-x-0.5"
              aria-hidden
            />
            <span className="truncate">{fromHome ? "社区" : spaceName}</span>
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
              spaceVisibility={spaceVisibility}
            />
          )}
        </div>
      }
    >
      <header className="motion-reveal" style={{ "--motion-delay": "60ms" } as CSSProperties}>
        <h1 className="font-serif text-[clamp(1.75rem,3.3vw,2.5rem)] leading-[1.32] font-semibold tracking-tight text-balance">
          {post.title}
        </h1>

        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs sm:text-[0.82rem] text-muted-foreground">
          {/* 作者 / 空间点入：胶囊底色强化可点暗示，仅当后端返回作者时展示 */}
          {post.authorUsername && (
            <Link
              href={`/u/${post.authorUsername}`}
              className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2 py-0.5 text-foreground/85 transition-colors duration-[var(--motion-quick)] hover:border-primary/40 hover:bg-primary/5 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <UserRoundIcon className="size-3 shrink-0 opacity-70" aria-hidden />
              <span className="max-w-36 truncate">{post.authorDisplayName?.trim() || post.authorUsername}</span>
            </Link>
          )}
          <Link
            href={preview ? backHref : `/${post.spaceSlug ?? spaceSlug}`}
            className="inline-flex items-center gap-1 rounded-full bg-muted/80 px-2 py-0.5 font-medium text-foreground/90 transition-colors duration-[var(--motion-quick)] hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {post.spaceIcon ? (
              <SpaceIcon icon={post.spaceIcon} className="size-4 shrink-0" />
            ) : (
              <BoxesIcon className="size-3 shrink-0 opacity-70" aria-hidden />
            )}
            <span className="max-w-36 truncate">{post.spaceName}</span>
          </Link>
          <time dateTime={post.publishedAt ?? post.createdAt}>
            {post.publishedAt ? formatDate(post.publishedAt) : "未发布"}
          </time>
          <span className="inline-flex items-center gap-1">
            <ClockIcon className="size-3.5" aria-hidden />
            {formatReadingTime(minutes)}
          </span>
          {/* 阅读量：后端没回时（兼容旧 API / owner 自己不开火）就不展示，避免空 “0 阅读” 尴尬 */}
          {typeof post.viewCount === "number" && (
            <PostViewCount
              key={`${spaceSlug}/${slug}`}
              spaceSlug={spaceSlug}
              postSlug={slug}
              initialCount={post.viewCount}
              skip={showMarkers || preview}
            />
          )}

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

          {/* 休眠态：标了公开但被私密空间按住，不给提示很容易误以为已经发布出去 */}
          {dormantPublic && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[0.65rem] text-amber-700 dark:text-amber-300"
              title="所在空间是私密的：这篇公开文章不会出现在空间、搜索与站点主页里，访客直接拿地址也是 404。空间转为公开后会自动按此标记曝光；如需现在就发给某个人，请用分享链接。"
            >
              <LockIcon className="size-3" aria-hidden />
              空间私密 · 访客不可达
            </span>
          )}
        </div>

        {post.summary?.trim() && (
          <p className="mt-5 border-s-2 border-primary/40 ps-4 text-[0.96rem] leading-relaxed text-muted-foreground text-pretty">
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
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl(post.coverImage.id, "raw")}
          alt=""
          className="mt-6 max-h-[55vh] w-full rounded-xl object-cover"
        />
      )}

      <div className="mt-8">
        <div className="min-w-0">
          <MarkdownRenderer content={post.contentMd} className="prose-wide" />

          {showMarkers && !preview && <ReferencePanel source={{ type: "post", id: post.id }} />}

          {(post.prev || post.next) && (
            <nav
              aria-label="上一篇 / 下一篇"
              className="mt-12 grid gap-3 border-t border-border/60 pt-6 sm:grid-cols-2"
            >
              {post.prev ? (
                <Link
                  href={`/${spaceSlug}/posts/${post.prev.slug}${backSuffix}`}
                  className="group flex min-w-0 flex-col gap-1 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-4 py-3 transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)] hover:-translate-y-0.5 hover:border-primary/35 hover:bg-accent/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <ChevronLeftIcon className="size-3.5 transition-transform duration-[var(--motion-standard)] group-hover:-translate-x-0.5" aria-hidden />
                    上一篇
                  </span>
                  <span className="line-clamp-2 font-serif text-base font-medium group-hover:text-primary">
                    {post.prev.title}
                  </span>
                </Link>
              ) : (
                <span aria-hidden className="hidden sm:block" />
              )}

              {post.next && (
                <Link
                  href={`/${spaceSlug}/posts/${post.next.slug}${backSuffix}`}
                  className="group flex min-w-0 flex-col gap-1 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-4 py-3 text-end transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)] hover:-translate-y-0.5 hover:border-primary/35 hover:bg-accent/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="inline-flex items-center justify-end gap-1 text-xs text-muted-foreground">
                    下一篇
                    <ChevronRightIcon className="size-3.5 transition-transform duration-[var(--motion-standard)] group-hover:translate-x-0.5" aria-hidden />
                  </span>
                  <span className="line-clamp-2 font-serif text-base font-medium group-hover:text-primary">
                    {post.next.title}
                  </span>
                </Link>
              )}
            </nav>
          )}

          <div className="mt-10 border-t border-border/60 pt-5">
            <Button asChild variant="ghost" size="sm" className="-ml-2.5 rounded-full text-muted-foreground">
              <Link href={backHref}>
                <ArrowLeftIcon className="size-3.5" aria-hidden />
                {fromHome ? "返回社区" : `返回${spaceName}`}
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </ReadingLayout>
  );
}
