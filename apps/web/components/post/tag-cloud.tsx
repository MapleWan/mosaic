import Link from "next/link";
import { HashIcon } from "lucide-react";

import { EmptyState } from "@/components/post/empty-state";
import { cn } from "@/lib/utils";
import type { TagDto } from "@maple/shared";

type TagCloudProps = {
  spaceSlug: string;
  tags: TagDto[];
  className?: string;
};

/** 按文章数加权：字号分四档，权重与最大计数成比例 */
function weightClass(count: number, max: number): string {
  if (max <= 1 || count <= 0) return "text-xs";
  const ratio = count / max;
  if (ratio > 0.75) return "text-lg font-medium";
  if (ratio > 0.5) return "text-base";
  if (ratio > 0.25) return "text-sm";
  return "text-xs";
}

/**
 * 标签云：标签是空间内的导航入口，计数只做视觉加权。
 * postCount 只统计当前访问者可见的文章，计数为 0 的标签（仅存在于私密/草稿文章）
 * 不展示，避免向匿名访客泄露私有内容的标签名。
 */
export function TagCloud({ spaceSlug, tags, className }: TagCloudProps) {
  const visibleTags = tags.filter((tag) => tag.postCount > 0);

  if (visibleTags.length === 0) {
    return (
      <EmptyState
        compact
        icon={<HashIcon className="size-4" />}
        title="还没有标签"
        description="文章发布后会自动出现在这里。"
      />
    );
  }

  const max = Math.max(...visibleTags.map((tag) => tag.postCount), 1);

  return (
    <ul className={cn("flex flex-wrap items-baseline gap-x-3 gap-y-1.5", className)}>
      {visibleTags.map((tag) => (
        <li key={tag.id} className="min-w-0">
          <Link
            href={`/${spaceSlug}/tags/${tag.slug}`}
            className={cn(
              "inline-flex max-w-full items-baseline rounded-sm text-muted-foreground",
              "transition-colors duration-[var(--motion-standard)] ease-[var(--ease-maple)] hover:text-primary hover:underline hover:decoration-primary/40 hover:underline-offset-4",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              weightClass(tag.postCount, max),
            )}
          >
            <span aria-hidden className="mr-0.5 opacity-50">
              #
            </span>
            <span className="truncate">{tag.name}</span>
            <span className="ml-1 font-mono text-[0.7em] tabular-nums opacity-60">{tag.postCount}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
