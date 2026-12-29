import type { Metadata } from "next";
import type { GrowthList, Trends } from "@maple/shared";
import { BrainIcon, CalendarDaysIcon, ChartLineIcon, GitBranchIcon, TargetIcon } from "lucide-react";
import Link from "next/link";
import { isRealDay } from "@/components/journal/journal-day";
import { JournalHeader } from "@/components/journal/journal-header";
import { WeeklyReview } from "@/components/journal/weekly-review";
import { GrowthPanel } from "@/components/journal/growth-panel";
import { TrendPanel } from "@/components/journal/trend-panel";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt, getWeeklyReview } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";

export const metadata: Metadata = { title: "个人复盘", robots: { index: false, follow: false } };
const path = "/journal/review";
const tabs = [
  ["week", "每周复盘", CalendarDaysIcon],
  ["trends", "跨周洞察", ChartLineIcon],
  ["goal", "目标", TargetIcon],
  ["decision", "决策", GitBranchIcon],
  ["memory", "成长记忆", BrainIcon],
] as const;

async function content(params: Record<string, string | string[] | undefined>, view: string) {
  const fallback = (error: Parameters<typeof PageError>[0]["error"]) => (
    <PageError error={error} title="暂时打不开" description="请返回复盘首页或稍后再试。" retryHref={path} />
  );
  if (view === "trends") {
    const { span, end } = params;
    const length = span === "8" || span === "12" ? span : "4";
    const query = "span=" + length + (typeof end === "string" && isRealDay(end) ? "&end=" + end : "");
    const result = await attempt(apiGet<Trends>("/journal/reviews/trends?" + query));
    return result.ok ? <TrendPanel key={query} initial={result.data} span={length} /> : fallback(result.error);
  }
  const growth = await attempt(apiGet<GrowthList>("/journal/reviews/growth"));
  if (view === "goal" || view === "memory" || view === "decision") {
    return growth.ok ? <GrowthPanel key={view} initial={growth.data} kind={view} /> : fallback(growth.error);
  }
  const { day } = params;
  const result = await attempt(getWeeklyReview(typeof day === "string" && isRealDay(day) ? day : undefined));
  if (!result.ok) return fallback(result.error);
  const due = growth.ok ? growth.data.records.filter(({ data }) =>
    data.kind === "decision" && !data.result && data.reviewDay <= growth.data.today).length : 0;
  return (
    <>
      {due > 0 && <Link href="?view=decision" className="mb-4 block rounded-xl bg-primary/10 px-4 py-3 text-sm text-primary">
        有 {due} 个决策到了回访时间，去对照当初的预期 →
      </Link>}
      <WeeklyReview key={result.data.weekStart} initial={result.data} />
    </>
  );
}

export default async function ReviewPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requireUser(path);
  if (!access.ok) return <PageError error={access.error} title="复盘暂时打不开" description="无法验证登录状态。" retryHref={path} />;
  const params = await searchParams;
  const view = tabs.find(([key]) => key === params.view)?.[0] ?? "week";
  return (
    <>
      <JournalHeader eyebrow="Journal / Reflection" title="个人复盘"
        description="看看哪些事在反复发生，哪些改变真的有用。这里的记录仅自己可见。" />
      <nav aria-label="复盘视图" className="section-tabs mb-5">
        {tabs.map(([key, label, Icon]) => (
          <Link key={key} href={key === "week" ? path : path + "?view=" + key} prefetch={false}
            aria-current={view === key ? "page" : undefined}
            className="section-tab">
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
      {await content(params, view)}
    </>
  );
}
