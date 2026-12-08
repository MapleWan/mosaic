import type { Metadata } from "next";

import { JournalHeader } from "@/components/journal/journal-header";
import { TodayLogPanel } from "@/components/journal/today-log-panel";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt, getJournalTemplates, getJournalToday } from "@/lib/api/public";

export const metadata: Metadata = {
  title: "工作日志",
  description: "写今天的工作日志并打卡。",
  robots: { index: false, follow: false },
};

/**
 * 工作日志页：只管今天的日志正文、打卡与日志模板。
 *
 * - 「今天」由服务端按 Asia/Shanghai 给出（initial.today），客户端不自算时区；
 * - 正文停止输入 1s 后自动 PUT 落库，离开页面前会先冲刷未保存内容；
 * - 模板接口失败不阻塞页面，仍可正常写日志与打卡；
 * - 按天回看的时间轴放在总览页（/journal），这里只做「写今天」。
 */
export default async function JournalLogPage() {
  const access = await requireUser("/journal/log");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="工作日志暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/journal/log"
      />
    );
  }

  const [todayResult, templatesResult] = await Promise.all([
    attempt(getJournalToday()),
    attempt(getJournalTemplates()),
  ]);

  if (!todayResult.ok) {
    return (
      <PageError
        error={todayResult.error}
        title="今天的记录暂时打不开"
        description="每日记录接口不可用，请确认后端服务后重试。"
        retryHref="/journal/log"
      />
    );
  }

  const today = todayResult.data;
  const templates = templatesResult.ok ? templatesResult.data : [];

  return (
    <>
      <JournalHeader
        eyebrow="Journal / Log"
        title="工作日志"
        description="写下今天做了什么、卡在哪里、明天打算怎么走；停止输入后自动保存，内容只有你自己看得到。"
      />

      <TodayLogPanel initial={today} templates={templates} />
    </>
  );
}