import type { Metadata } from "next";

import { JournalHeader } from "@/components/journal/journal-header";
import { TodayTodoPanel } from "@/components/journal/today-todo-panel";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt, getJournalToday, getJournalTodoTemplates } from "@/lib/api/public";

export const metadata: Metadata = {
  title: "今日待办",
  description: "列出今天的待办，可以写上时间段并按固定待办模板一键添加。",
  robots: { index: false, follow: false },
};

/**
 * 待办页：今天的待办清单 + 固定待办模板。
 *
 * - 勾选、编辑、排序立即保存，改完 router.refresh() 让服务端数据保持一致；
 * - 固定待办模板是追加，不覆盖已有待办；今天已有的相同条目会被自动跳过；
 * - 模板接口失败不阻塞页面，页面仍可正常增删待办。
 */
export default async function JournalTodosPage() {
  const access = await requireUser("/journal/todos");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="待办暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/journal/todos"
      />
    );
  }

  const [todayResult, todoTemplatesResult] = await Promise.all([
    attempt(getJournalToday()),
    attempt(getJournalTodoTemplates()),
  ]);

  if (!todayResult.ok) {
    return (
      <PageError
        error={todayResult.error}
        title="今天的待办暂时打不开"
        description="每日记录接口不可用，请确认后端服务后重试。"
        retryHref="/journal/todos"
      />
    );
  }

  const today = todayResult.data;
  const todoTemplates = todoTemplatesResult.ok ? todoTemplatesResult.data : [];

  return (
    <>
      <JournalHeader
        eyebrow="Journal / Todos"
        title="今日待办"
        description="把今天要做的事列出来：勾选、编辑、排序都立即保存，可以给每条写上时间段，也可以在总览页回看这一天的排期。"
      />

      <TodayTodoPanel initial={today} todoTemplates={todoTemplates} />
    </>
  );
}