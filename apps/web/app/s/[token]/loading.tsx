import { ProseSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** 分享阅读页加载态：容器与阅读列宽度对齐 s/[token]/page.tsx */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="加载中"
      className="mx-auto w-full max-w-page px-4 pb-8 pt-4 sm:px-6 sm:pb-10 sm:pt-5"
    >
      <div className="post-reading-column">
        <div className="flex items-center justify-between border-b border-border/60 py-2" aria-hidden>
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-5 w-24 rounded-full" />
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:mt-6" aria-hidden>
          <Skeleton className="h-10 w-3/4 max-w-2xl" />
          <Skeleton className="h-10 w-1/2 max-w-xl" />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3" aria-hidden>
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
