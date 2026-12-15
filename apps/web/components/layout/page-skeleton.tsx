import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * 路由级加载骨架的共享积木。
 * 结构、圆角与间距严格对齐真实组件（post-card / glass-panel / prose），
 * 让 loading.tsx → page.tsx 切换时不产生布局跳动。
 */

/** 单张文章卡片骨架：对齐 PostCard 的封面比例与 p-5 内容区 */
export function PostCardSkeleton() {
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-[var(--radius-xl)] border border-border/70 bg-card/60">
      <Skeleton className="aspect-[16/9] w-full rounded-none" />
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-5">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="mt-1 h-5 w-4/5" />
        <Skeleton className="h-5 w-3/5" />
        <Skeleton className="mt-1 h-3 w-full" />
        <Skeleton className="h-3 w-2/3" />
        <div className="mt-auto flex items-center gap-2.5 pt-3">
          <Skeleton className="h-3 w-12" />
          <Skeleton className="h-3 w-12" />
        </div>
      </div>
    </div>
  );
}

type PostGridSkeletonProps = {
  /** 与 PostList 的 columns 语义一致 */
  columns?: 1 | 2 | 3;
  /** 占位卡片数量，缺省按列数给一个合理值 */
  count?: number;
  className?: string;
};

/** 文章网格骨架：列数断点与 PostList 完全一致 */
export function PostGridSkeleton({ columns = 2, count, className }: PostGridSkeletonProps) {
  const total = count ?? (columns === 3 ? 6 : columns === 2 ? 4 : 3);
  return (
    <ul
      aria-hidden
      className={cn(
        "grid list-none gap-4 sm:gap-5",
        columns === 1 && "grid-cols-1",
        columns === 2 && "grid-cols-1 md:grid-cols-2",
        columns === 3 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 3xl:grid-cols-4",
        className,
      )}
    >
      {Array.from({ length: total }).map((_, index) => (
        <li key={index} className="min-w-0">
          <PostCardSkeleton />
        </li>
      ))}
    </ul>
  );
}

/** 页头骨架： eyebrow + 大标题 + 一到两行描述，对齐各页 header 结构 */
export function PageHeaderSkeleton({
  titleWidth = "w-48",
  lines = 1,
  className,
}: {
  titleWidth?: string;
  lines?: number;
  className?: string;
}) {
  return (
    <div aria-hidden className={cn("flex flex-col gap-3", className)}>
      <Skeleton className={cn("h-9 sm:h-10", titleWidth)} />
      {Array.from({ length: lines }).map((_, index) => (
        <Skeleton key={index} className={cn("h-4", index === lines - 1 ? "w-1/2" : "w-full max-w-2xl")} />
      ))}
    </div>
  );
}

/** 正文段落骨架：模拟 Markdown 阅读区的多行文本 */
export function ProseSkeleton({ paragraphs = 4, className }: { paragraphs?: number; className?: string }) {
  return (
    <div aria-hidden className={cn("flex flex-col gap-4", className)}>
      {Array.from({ length: paragraphs }).map((_, index) => (
        <div key={index} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className={cn("h-4", index % 2 === 0 ? "w-11/12" : "w-2/3")} />
        </div>
      ))}
    </div>
  );
}
