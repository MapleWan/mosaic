import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";

import { MarkdownRenderer } from "@/components/markdown/markdown-renderer";
import { Badge } from "@/components/ui/badge";
import { ReferencePanel } from "@/components/knowledge/reference-panel";
import { formatDateTime } from "@/lib/format";
import type { DailyEntryDto } from "@maple/shared";

import { formatDayLabel, weekdayLabel } from "./journal-day";

type DayLogCardProps = {
  day: string;
  entry: DailyEntryDto | null;
  today: string;
};

/**
 * 某一天的工作日志卡片（服务端组件）。
 *
 * 与时间轴卡片分开：时间轴回答「这一天怎么排」，这里回答「这一天写了什么」。
 * 正文走 MarkdownRenderer（async 服务端组件），并套 .prose-journal 收紧排版——
 * 阅读页的 .prose-maple 是给整页正文设计的（1.0625rem / 行高 1.8 / 二级标题带分隔线），
 * 塞进卡片里会显得松散。
 *
 * 这里只读回顾；要改写当天日志请到「工作日志」页签。
 */
export async function DayLogCard({ day, entry, today }: DayLogCardProps) {
  return (
    <article className="glass-panel p-5 sm:p-6">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
          Log
        </p>
        <span className="text-xs text-muted-foreground">
          {formatDayLabel(day)} {weekdayLabel(day)}
        </span>
        {day === today && <Badge variant="outline">今天</Badge>}
        {entry?.checkedIn && <Badge variant="secondary">已打卡</Badge>}
        {entry && (
          <span className="ml-auto text-[0.7rem] text-muted-foreground">
            更新于 {formatDateTime(entry.updatedAt)}
          </span>
        )}
      </header>

      <div className="mt-3">
        {entry?.contentMd.trim() ? (
          <MarkdownRenderer content={entry.contentMd} className="prose-journal" />
        ) : (
          <p className="text-sm text-muted-foreground">
            {day === today ? "今天还没写日志" : "这一天没有写日志"}
          </p>
        )}
      </div>

      {day === today && (
        <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
          <ArrowRightIcon className="size-3.5" aria-hidden />
          <Link
            href="/journal/log"
            className="underline underline-offset-4 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            去工作日志页继续写
          </Link>
        </p>
      )}
      {entry && <ReferencePanel source={{ type: "journal", id: entry.id }} />}
    </article>
  );
}
