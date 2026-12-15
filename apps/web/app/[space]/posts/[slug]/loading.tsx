import { ProseSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** 文章详情加载态：返回行 + 大标题 + meta 胶囊 + 正文段落，容器对齐 posts/[slug]/page.tsx */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="加载中"
      className="mx-auto w-full max-w-page px-4 pb-8 pt-4 sm:px-6 sm:pb-10 sm:pt-5"
    >
      <div className="post-reading-column">
        <Skeleton className="h-4 w-28" />

        <div className="mt-4 flex flex-col gap-3 sm:mt-6" aria-hidden>
          <Skeleton className="h-10 w-3/4 max-w-2xl" />
          <Skeleton className="h-10 w-1/2 max-w-xl" />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3" aria-hidden>
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-16" />
        </div>

        <div className="mt-8 min-w-0">
          <ProseSkeleton paragraphs={6} />
        </div>
      </div>
    </div>
  );
}
