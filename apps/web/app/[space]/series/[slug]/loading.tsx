import { Skeleton } from "@/components/ui/skeleton";

/** 系列详情加载态：返回 + 玻璃面板 header + 序号列表，容器对齐 series/[slug]/page.tsx（max-w-4xl） */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="加载中"
      className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-14"
    >
      <Skeleton className="h-3 w-24" />

      <header className="glass-panel mt-4 p-6 sm:p-8" aria-hidden>
        <Skeleton className="h-3 w-16" />
        <Skeleton className="mt-3 h-9 w-2/3" />
        <Skeleton className="mt-3 h-4 w-1/2" />
      </header>

      <ol className="mt-8 flex flex-col gap-3" aria-hidden>
        {Array.from({ length: 5 }).map((_, index) => (
          <li
            key={index}
            className="flex items-start gap-4 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-4 py-4 sm:px-5"
          >
            <Skeleton className="h-6 w-8 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
