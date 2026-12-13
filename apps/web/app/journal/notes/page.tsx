import type { Metadata } from "next";

import { JournalHeader } from "@/components/journal/journal-header";
import { NotesWall } from "@/components/notes/notes-wall";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt, getJournalToday, getNotes } from "@/lib/api/public";

export const metadata: Metadata = {
  title: "便笺",
  description: "随手记下的念头都在这里：置顶、换色、搜索，还能一键转成今日待办。",
  robots: { index: false, follow: false },
};

/**
 * 便笺墙页：回看与管理视图。
 *
 * 速记的主入口是左下角全局浮层（NotesLauncher），这页负责攒出来之后的
 * 搜索 / 筛选 / 排序 / 编辑；首屏数据由 RSC 拉取，之后的增删改都在
 * 组件态里乐观维护。
 */
export default async function JournalNotesPage() {
  const access = await requireUser("/journal/notes");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="便笺暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/journal/notes"
      />
    );
  }

  const [notesResult, todayResult] = await Promise.all([
    attempt(getNotes()),
    attempt(getJournalToday()),
  ]);

  if (!notesResult.ok) {
    return (
      <PageError
        error={notesResult.error}
        title="便笺暂时打不开"
        description="便笺接口不可用，请确认后端服务后重试。"
        retryHref="/journal/notes"
      />
    );
  }

  // 「转为待办」需要服务端口径的今天；拉不到时降级——墙照常看，转待办按本地日期兜底
  const today = todayResult.ok ? todayResult.data.today : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });

  return (
    <>
      <JournalHeader
        eyebrow="Journal / Notes"
        title="便笺"
        description="接住转瞬即逝的念头：不进时间轴、不讲究结构，回头在这里翻。想起什么，也可以随时点左下角的便笺按钮速记。"
      />

      <NotesWall initialNotes={notesResult.data} today={today} />
    </>
  );
}
