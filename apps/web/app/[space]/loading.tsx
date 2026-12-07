import { PageHeaderSkeleton, PostGridSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** 空间页加载态：header + 左列表(2列) + 右侧标签/系列栏，布局对齐 app/[space]/page.tsx */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="加载中"
      className="mx-auto w-full max-w-page px-4 pb-10 pt-6 sm:px-6 sm:pb-14 sm:pt-8"
    >
      <header className="border-b border-border/60 pb-8">
        <PageHeaderSkeleton titleWidth="w-52" lines={2} />
        <div className="mt-5 flex gap-5" aria-hidden>
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-16" />
        </div>
      </header>

      <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <section className="min-w-0">
          <div className="mb-4 flex items-baseline justify-between gap-3">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-3 w-16" />
          </div>
          <PostGridSkeleton columns={2} count={4} />
        </section>

        <aside className="flex min-w-0 flex-col gap-6" aria-hidden>
          <div className="glass-panel p-5">
            <Skeleton className="mb-3 h-4 w-16" />
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: 8 }).map((_, index) => (
                <Skeleton key={index} className="h-6 w-16 rounded-full" />
              ))}
            </div>
          </div>
          <div className="glass-panel p-5">
            <Skeleton className="mb-3 h-4 w-16" />
            <div className="flex flex-col gap-2.5">
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-4 w-full" />
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
