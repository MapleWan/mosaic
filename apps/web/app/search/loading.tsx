import { Skeleton } from "@/components/ui/skeleton";

/** 搜索页加载态：header + 搜索框 + 结果列表，容器对齐 search/page.tsx（max-w-4xl） */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="加载中"
      className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-14"
    >
      <header>
        <Skeleton className="h-3 w-16" />
        <Skeleton className="mt-3 h-10 w-32" />
        <div className="mt-6 flex max-w-xl items-center gap-2" aria-hidden>
          <Skeleton className="h-11 flex-1 rounded-full" />
          <Skeleton className="h-11 w-24 shrink-0 rounded-full" />
        </div>
      </header>

      <section className="mt-8" aria-hidden>
        <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-16" />
        </div>
        <ul className="mt-2 flex flex-col divide-y divide-border/60">
          {Array.from({ length: 5 }).map((_, index) => (
            <li key={index} className="flex flex-col gap-2 py-5">
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-4/5" />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
