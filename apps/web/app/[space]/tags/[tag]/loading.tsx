import { PostGridSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** 标签页加载态：返回 + 玻璃面板 header + 文章网格(2列)，容器对齐 tags/[tag]/page.tsx */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="加载中"
      className="mx-auto w-full max-w-page px-4 py-10 sm:px-6 sm:py-14"
    >
      <Skeleton className="h-3 w-24" />

      <header className="glass-panel mt-4 p-6 sm:p-8" aria-hidden>
        <Skeleton className="h-3 w-12" />
        <Skeleton className="mt-3 h-9 w-40" />
        <Skeleton className="mt-3 h-4 w-28" />
      </header>

      <section className="mt-8">
        <PostGridSkeleton columns={2} count={4} />
      </section>
    </div>
  );
}
