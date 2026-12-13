import { Skeleton } from "@/components/ui/skeleton";

/** 智能体工作台加载态：左右两栏与顶栏的尺寸对齐真实布局，切过去不跳动 */
export default function AgentsLoading() {
  return (
    <div role="status" aria-label="加载中" className="glass-panel flex min-h-0 flex-1 overflow-hidden">
      <div className="hidden w-[18rem] shrink-0 flex-col gap-3 border-r border-border/60 p-3 lg:flex">
        <Skeleton className="h-9 w-full rounded-[var(--radius-lg)]" />
        <Skeleton className="h-8 w-full rounded-[var(--radius-md)]" />
        <div className="mt-1 flex flex-col gap-3">
          {Array.from({ length: 7 }).map((_, index) => (
            <div key={index} className="flex flex-col gap-1.5 py-1">
              <Skeleton className="h-3 w-3/4" />
              <Skeleton className="h-2.5 w-1/3" />
            </div>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/60 px-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="ml-auto h-7 w-24 rounded-full" />
          <Skeleton className="h-7 w-28 rounded-full" />
        </div>
        <div className="flex flex-1 flex-col justify-end gap-4 p-6">
          <Skeleton className="h-10 w-1/2 self-end rounded-[var(--radius-lg)]" />
          <div className="space-y-2">
            <Skeleton className="h-3 w-2/3" />
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="h-24 w-full rounded-[calc(var(--radius-lg)+0.25rem)]" />
        </div>
      </div>
    </div>
  );
}
