import { PostGridSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** 用户主页加载态：资料卡 + 公开空间网格 + 三列文章网格，容器对齐 u/[username]/page.tsx */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="加载中"
      className="mx-auto w-full max-w-page px-4 py-10 sm:px-6 sm:py-14"
    >
      <header className="glass-panel flex flex-col gap-6 p-6 sm:flex-row sm:items-start sm:p-8">
        <Skeleton className="size-24 shrink-0 rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col gap-3" aria-hidden>
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-4 w-full max-w-2xl" />
          <div className="mt-1 flex gap-2">
            <Skeleton className="h-7 w-24 rounded-full" />
            <Skeleton className="h-7 w-24 rounded-full" />
          </div>
        </div>
      </header>

      <section className="mt-10" aria-hidden>
        <Skeleton className="mb-4 h-5 w-24" />
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <li
              key={index}
              className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border/70 bg-card/50 p-4"
            >
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="mt-1 h-3 w-24" />
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10 min-w-0">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-3 w-16" />
        </div>
        <PostGridSkeleton columns={3} count={6} />
      </section>
    </div>
  );
}
