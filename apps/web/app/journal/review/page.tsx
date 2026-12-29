import type { Metadata } from "next";

import { isRealDay } from "@/components/journal/journal-day";
import { JournalHeader } from "@/components/journal/journal-header";
import { WeeklyReview } from "@/components/journal/weekly-review";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt, getWeeklyReview } from "@/lib/api/public";

export const metadata: Metadata = {
  title: "每周复盘",
  description: "回顾这一周的记录，看看上周的计划进展如何，再选一件值得尝试的事。",
  robots: { index: false, follow: false },
};

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string | string[] }>;
}) {
  const path = "/journal/review";
  const access = await requireUser(path);
  if (!access.ok) {
    return <PageError error={access.error} title="复盘暂时打不开" description="无法验证登录状态。" retryHref={path} />;
  }
  const { day } = await searchParams;
  const result = await attempt(getWeeklyReview(typeof day === "string" && isRealDay(day) ? day : undefined));
  if (!result.ok) {
    return <PageError error={result.error} title="复盘暂时打不开" description="请返回本周或稍后再试。" retryHref={path} />;
  }
  return (
    <>
      <JournalHeader
        eyebrow="Journal / Weekly review"
        title="每周复盘"
        description="回头看看这周做了什么，再选一件下周想试的事。复盘仅自己可见。"
      />
      <WeeklyReview key={result.data.weekStart} initial={result.data} />
    </>
  );
}
