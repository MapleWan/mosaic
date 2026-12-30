import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * 路由级加载骨架的共享积木。
 * 结构、圆角与间距严格对齐真实组件（post-card / glass-panel / prose），
 * 让 loading.tsx → page.tsx 切换时不产生布局跳动。
 */

export function PostListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <ul aria-hidden className="divide-y divide-border/70">
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className="flex items-center gap-6 py-6">
          <div className="flex-1 space-y-3">
            <Skeleton className="h-5 w-3/5" />
            <Skeleton className="hidden h-4 w-4/5 sm:block" />
            <Skeleton className="h-3 w-1/3" />
          </div>
          <Skeleton className="aspect-[16/9] w-20 sm:w-36" />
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
