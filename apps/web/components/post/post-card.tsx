import { SpaceIcon } from "@/components/space-icon";
import Link from "next/link";
import { FileTextIcon, LockIcon } from "lucide-react";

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
  lead?: boolean;
};

/** 封面地址：图片一律经 API 代理，服务端判定可见性 */
export function imageUrl(id: string, variant: "thumb" | "raw" = "thumb"): string {
  return `/api/images/${id}${variant === "thumb" ? "?variant=thumb" : ""}`;
}

export function PostCard({
  post,
  showSpace = false,
  hrefSuffix = "",
  showMarkers = false,
  headingLevel: Heading = "h3",
  className,
  lead,
}: PostCardProps) {
  const href = `/${post.spaceSlug}/posts/${post.slug}${hrefSuffix}`;
  const date = formatPostDate(post);
  const tags = post.tags ?? [];
  const visibleTags = tags.slice(0, 3);
  const restCount = tags.length - visibleTags.length;

  return (
    <article className={cn("group relative flex items-center gap-4 py-5 sm:gap-7 sm:py-6", className,
      lead && "flex-col-reverse items-stretch sm:flex-row-reverse sm:items-center sm:gap-10 sm:py-9")}>
      <div className="min-w-0 flex-1">
        {showSpace && (
          <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
            {post.authorUsername && (
              <Link className="relative z-10 truncate text-primary hover:underline" href={`/u/${post.authorUsername}`}>
                {post.authorDisplayName?.trim() || post.authorUsername}
              </Link>
            )}
            <Link className="relative z-10 truncate hover:underline" href={`/${post.spaceSlug}`}>
              {post.spaceIcon && <SpaceIcon icon={post.spaceIcon} className="mr-1 inline-block size-4" />}
              {post.spaceName}
            </Link>
          </div>
        )}
        <Heading className={cn("font-semibold tracking-tight text-balance group-hover:text-primary",
          lead ? "font-serif text-2xl leading-snug sm:text-3xl" : "text-base sm:text-lg")}>
          <Link href={href} className="line-clamp-2 break-words after:absolute after:inset-0">{post.title}</Link>
        </Heading>
        {post.summary?.trim() && <p className={cn("mt-1.5 text-sm leading-relaxed text-muted-foreground",
          lead ? "line-clamp-3" : "hidden sm:line-clamp-2")}>{post.summary}</p>}
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {showMarkers && post.status === "draft" && <span className="inline-flex items-center gap-1"><FileTextIcon className="size-3" />草稿</span>}
          {showMarkers && post.visibility === "private" && <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300"><LockIcon className="size-3" />私密</span>}
          <time dateTime={post.publishedAt ?? post.createdAt}>{date}</time>
          {post.series && <span className="truncate">{post.series.name}{post.series.order != null && ` #${post.series.order}`}</span>}
          {visibleTags.map(tag => <span key={tag} className="hidden truncate sm:block">#{tag}</span>)}
          {restCount > 0 && <span className="hidden sm:block">+{restCount}</span>}
        </div>
      </div>
      {post.coverImage && (
        <div className={cn("shrink-0 overflow-hidden rounded-xl bg-muted",
          lead ? "aspect-[2/1] w-full sm:w-1/2" : "aspect-[4/3] w-20 sm:aspect-[16/9] sm:w-[clamp(7rem,13vw,11rem)]")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="" src={imageUrl(post.coverImage.id, lead ? "raw" : "thumb")} loading={lead ? "eager" : "lazy"}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-105" />
        </div>
      )}
    </article>
  );
}
