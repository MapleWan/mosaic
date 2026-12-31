import { PERSONAL_TYPE_NAMES, type PersonalItem } from "@maple/shared";
import { CalendarDaysIcon, FileTextIcon, SproutIcon, StickyNoteIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const symbols = {
  post: [FileTextIcon, "bg-primary/10 text-primary"],
  journal: [CalendarDaysIcon, "bg-sky-500/10 text-sky-700 dark:text-sky-300"],
  note: [StickyNoteIcon, "bg-amber-500/10 text-amber-700 dark:text-amber-300"],
  growth_memory: [SproutIcon, "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"],
} as const;

export function RecordRow({ item, compact }: {
  item: PersonalItem; compact?: boolean;
}) {
  const [Icon, color] = symbols[item.type];
  // 日志和便笺没有单独的标题。把摘录作为主行，避免首句重复出现。
  const untitled = item.type === "journal" || item.type === "note";
  const title = untitled && item.excerpt ? item.excerpt : item.title;
  const excerpt = !compact && !untitled && item.excerpt !== item.title ? item.excerpt : "";
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
      <span className={cn("grid shrink-0 place-items-center rounded-lg", compact ? "size-7" : "size-9", color)}>
        <Icon className={compact ? "size-4" : "size-[1.15rem]"} aria-hidden />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-center gap-x-1.5 text-xs font-normal text-muted-foreground">
          <span>{PERSONAL_TYPE_NAMES[item.type]}</span>
          {item.space && <span className="max-w-32 truncate">{item.space}</span>}
          {item.draft && <span>草稿</span>}
          <span>{item.day}</span>
        </span>
        <span className={cn("text-sm leading-5 font-medium wrap-anywhere", compact ? "line-clamp-1" : "line-clamp-2")}>{title}</span>
        {excerpt && <span className="line-clamp-1 text-xs leading-5 font-normal text-muted-foreground">{excerpt}</span>}
      </span>
    </span>
  );
}
