import Link from "next/link";
import { ChevronRightIcon, LibraryIcon } from "lucide-react";

import { EmptyState } from "@/components/post/empty-state";
import { cn } from "@/lib/utils";
import type { SeriesDto } from "@maple/shared";

type SeriesListProps = {
  spaceSlug: string;
  series: SeriesDto[];
  className?: string;
};

/** 系列列表：一行一个系列，右侧是篇数与进入箭头 */
export function SeriesList({ spaceSlug, series, className }: SeriesListProps) {
  if (series.length === 0) {
    return (
      <EmptyState
        compact
        icon={<LibraryIcon className="size-4" />}
        title="还没有系列"
        description="把同一主题的文章串成系列后会出现在这里。"
      />
    );
  }

  return (
    <ul className={cn("flex flex-col gap-2", className)}>
      {series.map((item) => (
        <li key={item.id} className="min-w-0">
          <Link
            href={`/${spaceSlug}/series/${item.slug}`}
            className="group flex items-start gap-3 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-4 py-3 transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)] hover:-translate-y-0.5 hover:border-primary/35 hover:bg-accent/60 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
          >
            <span
              aria-hidden
              className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[calc(var(--radius)*0.6)] bg-accent text-accent-foreground transition-colors duration-[var(--motion-standard)] group-hover:bg-primary group-hover:text-primary-foreground"
            >
              <LibraryIcon className="size-4" />
            </span>

            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate font-serif text-[0.98rem] font-medium tracking-tight">
                  {item.name}
                </span>
                <span className="shrink-0 font-mono text-[0.7rem] text-muted-foreground tabular-nums">
                  {item.postCount} 篇
                </span>
              </span>
              {item.description && (
                <span className="mt-0.5 line-clamp-1 block text-xs leading-relaxed text-muted-foreground">
                  {item.description}
                </span>
              )}
            </span>

            <ChevronRightIcon
              aria-hidden
              className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--motion-standard)] ease-[var(--ease-maple)] group-hover:translate-x-1 group-hover:text-primary"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
