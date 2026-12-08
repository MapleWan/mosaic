import { Skeleton } from "@/components/ui/skeleton";

/** 每日记录加载态：容器由 app/journal/layout.tsx 提供，这里只出骨架 */
export default function JournalLoading() {
  return (
    <div role="status" aria-label="加载中">
      <header className="mb-6 space-y-3">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} className="h-24 rounded-[var(--radius-xl)]" />
        ))}
      </div>

      <Skeleton className="mt-4 h-72 rounded-[var(--radius-xl)]" />
      <Skeleton className="mt-4 h-40 rounded-[var(--radius-xl)]" />
    </div>
  );
}