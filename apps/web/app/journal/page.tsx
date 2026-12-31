import type { Metadata } from "next";

import { DayLogCard } from "@/components/journal/day-log-card";
import { DayPicker } from "@/components/journal/day-picker";
import { DayTimeline } from "@/components/journal/day-timeline";
import { JournalHeader } from "@/components/journal/journal-header";
import { isRealDay } from "@/components/journal/journal-day";
import { StatsBar } from "@/components/journal/stats-bar";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt, getJournalDay, getJournalToday } from "@/lib/api/public";

export const metadata: Metadata = {
  title: "每日记录",
  description: "每天的工作日志、待办与打卡，按天回看。",
  robots: { index: false, follow: false },
};

/**
 * 每日记录总览页。
 *
 * 三块内容：统计、时间轴（这一天的待办怎么排）、工作日志（这一天写了什么）。
 * 后两块按天回看，用 `?day=YYYY-MM-DD` 记日期：刷新、分享、前进后退都停在同一天，
 * 参数非法或日期不存在时回落今天，不报错。
 *
 * 具体写作在 /journal/log、待办清单在 /journal/todos——三条独立路由，页签状态天然写进 URL。
 */
type JournalPageProps = {
  searchParams: Promise<{ day?: string | string[] }>;
};

export default async function JournalPage({ searchParams }: JournalPageProps) {
  const access = await requireUser("/journal");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="每日记录暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/journal"
      />
    );
  }

  const { day: dayParam } = await searchParams;
  const rawDay = Array.isArray(dayParam) ? dayParam[0] : dayParam;

  const todayResult = await attempt(getJournalToday());
  if (!todayResult.ok) {
    return (
      <PageError
        error={todayResult.error}
        title="今天的记录暂时打不开"
        description="每日记录接口不可用，请确认后端服务后重试。"
        retryHref="/journal"
      />
    );
  }

  const today = todayResult.data;

  const selectedDay = rawDay && isRealDay(rawDay) ? rawDay : today.today;
  const dayResult =
    selectedDay === today.today
      ? { ok: true as const, data: { day: today.today, entry: today.entry } }
      : await attempt(getJournalDay(selectedDay));

  return (
    <>
      <JournalHeader
        eyebrow="Journal / Overview"
        title="每日记录"
        description="仅自己可见"
      />

      <StatsBar stats={today.stats} />

      <div className="mt-6 mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium">{selectedDay}</h2>
        <DayPicker day={selectedDay} today={today.today} />
      </div>
      <div className="grid items-start gap-7 xl:grid-cols-2">
        <section aria-labelledby="journal-log-heading" className="min-w-0">
          <h2
            id="journal-log-heading"
            className="mb-4 scroll-mt-24 font-serif text-lg font-medium tracking-tight"
          >
            工作日志
          </h2>

          {dayResult.ok ? (
            <DayLogCard
              day={dayResult.data.day}
              entry={dayResult.data.entry}
              today={today.today}
            />
          ) : (
            <PageError
              error={dayResult.error}
              title="这一天的日志暂时打不开"
              description="每日记录接口不可用，请确认后端服务后重试。"
              retryHref={`/journal?day=${selectedDay}`}
            />
          )}
        </section>
        <section aria-labelledby="journal-timeline-heading" className="min-w-0">
          <h2 id="journal-timeline-heading" className="mb-4 text-lg font-medium">待办时间轴</h2>
          {dayResult.ok ? (
            <DayTimeline
              day={dayResult.data.day}
              entry={dayResult.data.entry}
              today={today.today}
            />
          ) : (
            <PageError
              error={dayResult.error}
              title="这一天的记录暂时打不开"
              description="每日记录接口不可用，请确认后端服务后重试。"
              retryHref={`/journal?day=${selectedDay}`}
            />
          )}
        </section>
      </div>
    </>
  );
}
