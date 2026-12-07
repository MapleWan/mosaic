import { PageHeaderSkeleton, PostGridSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** 首页 feed 加载态：容器与 app/page.tsx 一致（max-w-page），header + 三列卡片网格 */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="加载中"
      className="mx-auto w-full max-w-page px-4 pb-10 pt-6 sm:px-6 sm:pb-14 sm:pt-8"
    >
      <header className="border-b border-border/60 pb-8">
        <PageHeaderSkeleton titleWidth="w-40" lines={1} />
      </header>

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
