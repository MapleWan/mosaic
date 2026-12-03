import type { CSSProperties, ReactNode } from "react";
import { InboxIcon } from "lucide-react";

import { EmptyState } from "@/components/post/empty-state";
import { PostCard } from "@/components/post/post-card";
import { cn } from "@/lib/utils";
import type { PostListItemDto } from "@maple/shared";

type PostListProps = {
  posts: PostListItemDto[];
  showSpace?: boolean;
  /** 透传给每张卡片详情链接的来源后缀（如 "?from=home"） */
  hrefSuffix?: string;
  showMarkers?: boolean;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  /** 单列 / 双列 / 三列 */
  columns?: 1 | 2 | 3;
  className?: string;
};

/** 文章网格：空数组时自动落到空状态，页面不必重复判断 */
export function PostList({
  posts,
  showSpace = false,
  hrefSuffix = "",
  showMarkers = false,
  emptyTitle = "这里还没有文章",
  emptyDescription,
  emptyAction,
  columns = 2,
  className,
}: PostListProps) {
  if (posts.length === 0) {
    return (
      <EmptyState
        icon={<InboxIcon className="size-5" />}
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
      />
    );
  }

  return (
    <ul
      className={cn(
        "grid list-none gap-4 sm:gap-5",
        columns === 1 && "grid-cols-1",
        columns === 2 && "grid-cols-1 md:grid-cols-2",
        columns === 3 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
        className,
      )}
    >
      {posts.map((post, index) => (
        <li
          key={post.id}
          className="motion-stagger min-w-0"
          style={{ "--motion-index": Math.min(index, 6) } as CSSProperties}
        >
          <PostCard post={post} showSpace={showSpace} hrefSuffix={hrefSuffix} showMarkers={showMarkers} />
        </li>
      ))}
    </ul>
  );
}
