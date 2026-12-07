import Link from "next/link";
import { BoxesIcon, FileTextIcon, LibraryIcon, LockIcon, UserRoundIcon } from "lucide-react";

import { formatPostDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PostListItemDto } from "@maple/shared";

type PostCardProps = {
  post: PostListItemDto;
  /** 跨空间列表（首页 / 搜索）显示空间名 */
  showSpace?: boolean;
  /** 拼在详情链接后的来源上下文（如 "?from=home"），供文章页「返回」决策用 */
  hrefSuffix?: string;
  /** 是否展示私密 / 草稿标记；只应在空间 owner（canManage）时传 true */
  showMarkers?: boolean;
  /** 标题层级：列表页 h3，详情页侧栏可用 h2 */
  headingLevel?: "h2" | "h3";
  className?: string;
};

/** 封面地址：图片一律经 API 代理，服务端判定可见性 */
export function imageUrl(id: string, variant: "thumb" | "raw" = "thumb"): string {
  return `/api/images/${id}${variant === "thumb" ? "?variant=thumb" : ""}`;
}

/** 用 post.id 哈希出一个稳定的渐变方向，让占位封面之间略有差异 */
function coverTone(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 6;
}

export function PostCard({
  post,
  showSpace = false,
  hrefSuffix = "",
  showMarkers = false,
  headingLevel: Heading = "h3",
  className,
}: PostCardProps) {
  const href = `/${post.spaceSlug}/posts/${post.slug}${hrefSuffix}`;
  const date = formatPostDate(post);
  const tags = post.tags ?? [];
  const visibleTags = tags.slice(0, 3);
  const restCount = tags.length - visibleTags.length;
  const initial = Array.from(post.title.trim())[0] ?? "文";

  return (
    <article
      className={cn(
        "group/post-card relative flex h-full min-w-0 flex-col overflow-hidden rounded-[var(--radius-xl)] border border-border/70 bg-card/60",
        "transition-[transform,border-color,box-shadow] duration-[var(--motion-slow)] ease-[var(--ease-maple)]",
        "hover:border-primary/35 hover:shadow-[0_18px_40px_-28px_color-mix(in_srgb,var(--primary)_45%,transparent)]",
        "focus-within:border-primary/45",
        className,
      )}
    >
      {post.coverImage ? (
        <div className="relative aspect-[2/1] overflow-hidden border-b border-border/60 bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl(post.coverImage.id)}
            alt={`${post.title} 的封面`}
            width={post.coverImage.width}
            height={post.coverImage.height}
            loading="lazy"
            decoding="async"
            className="size-full object-cover transition-transform duration-500 ease-[var(--ease-maple)] group-hover/post-card:scale-[1.025] group-focus-within/post-card:scale-[1.025]"
          />
        </div>
      ) : (
        /* 无封面时的默认占位：保持同比例，让网格里的卡片高度一致 */
        <div
          aria-hidden
          className="relative aspect-[2/1] overflow-hidden border-b border-border/60"
          style={{
            background: `linear-gradient(${105 + coverTone(post.id) * 30}deg, color-mix(in srgb, var(--primary) 12%, transparent) 0%, color-mix(in srgb, var(--accent) 28%, transparent) 100%)`,
          }}
        >
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="font-serif text-[2.1rem] leading-none font-semibold text-foreground/12 select-none transition-transform duration-500 ease-[var(--ease-maple)] group-hover/post-card:scale-105">
              {initial}
            </span>
          </span>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {/* 首页聚合 feed 才返回作者；z-20 让链接浮在整卡热区之上可点；胶囊底色强化可点暗示 */}
          {showSpace && post.authorUsername && (
            <>
              <Link
                href={`/u/${post.authorUsername}`}
                className="relative z-20 inline-flex items-center gap-1 rounded-full bg-muted/80 px-2 py-0.5 font-medium text-foreground/90 transition-colors duration-[var(--motion-quick)] hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <UserRoundIcon className="size-3 shrink-0 opacity-70" aria-hidden />
                <span className="max-w-28 truncate">{post.authorDisplayName?.trim() || post.authorUsername}</span>
              </Link>
              <span aria-hidden>·</span>
            </>
          )}
          {showSpace && (
            <>
              <Link
                href={`/${post.spaceSlug}`}
                className="relative z-20 inline-flex items-center gap-1 rounded-full bg-muted/80 px-2 py-0.5 font-medium text-foreground/90 transition-colors duration-[var(--motion-quick)] hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <BoxesIcon className="size-3 shrink-0 opacity-70" aria-hidden />
                <span className="max-w-28 truncate">{post.spaceName}</span>
              </Link>
              <span aria-hidden>·</span>
            </>
          )}
          <time dateTime={post.publishedAt ?? post.createdAt}>{date}</time>

          {showMarkers && post.visibility === "private" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[0.65rem] text-amber-700 dark:text-amber-300">
              <LockIcon className="size-3" aria-hidden />
              私密
            </span>
          )}
          {showMarkers && post.status === "draft" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[0.65rem] text-muted-foreground">
              <FileTextIcon className="size-3" aria-hidden />
              草稿
            </span>
          )}
          {showMarkers && post.series?.order != null && (
            <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-[0.65rem]">
              系列 #{post.series.order}
            </span>
          )}
        </div>

        <Heading className="line-clamp-2 font-serif text-[1.02rem] leading-snug font-semibold tracking-tight text-balance">
          <Link
            href={href}
            className="rounded-sm decoration-primary/40 decoration-2 underline-offset-[6px] transition-colors after:absolute after:inset-0 after:z-10 after:content-[''] group-hover/post-card:text-primary group-hover/post-card:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
          >
            {post.title}
          </Link>
        </Heading>

        <p className="line-clamp-2 text-[0.8rem] leading-snug text-muted-foreground">
          {post.summary?.trim() || "暂无摘要 —— 点开读正文。"}
        </p>

        {/* 底部元信息行永远渲染并预留高度（min-h-5），有无标签的卡片底部对齐、等高；标签用轻量 hashtag 文字而非胶囊 */}
        <div className="mt-auto flex min-h-5 flex-wrap items-center gap-x-2.5 gap-y-1 pt-2.5 text-xs text-muted-foreground">
          {post.series && (
            <span className="inline-flex max-w-full items-center gap-1">
              <LibraryIcon className="size-3 shrink-0 opacity-60" aria-hidden />
              <span className="truncate">系列 · {post.series.name}</span>
            </span>
          )}
          {visibleTags.map((tag) => (
            <span key={tag} className="inline-flex max-w-full items-baseline">
              <span aria-hidden className="opacity-50">
                #
              </span>
              <span className="truncate">{tag}</span>
            </span>
          ))}
          {restCount > 0 && <span className="tabular-nums">+{restCount}</span>}
        </div>
      </div>
    </article>
  );
}
