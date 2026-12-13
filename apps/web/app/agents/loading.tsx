import { Skeleton } from "@/components/ui/skeleton";

/** 智能体工作台加载态：外壳由 app/agents/layout.tsx 提供，这里只对齐页头 + 会话条 + 对话面板的尺寸 */
export default function AgentsLoading() {
  return (
    <div role="status" aria-label="加载中" className="flex flex-col">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-6">
        <div className="space-y-3">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-4 w-full max-w-xl" />
        </div>
        <Skeleton className="h-8 w-36" />
      </header>

      <Skeleton className="mb-5 h-11 w-full rounded-[calc(var(--radius-md)+0.375rem)]" />

      <Skeleton className="h-[26rem] w-full rounded-[var(--radius-xl)]" />
    </div>
  );
}
