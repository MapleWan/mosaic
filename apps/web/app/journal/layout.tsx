import type { ReactNode } from "react";

/**
 * 每日记录区统一外壳：容器宽度与上下留白只在这里定义一次。
 * 总览 / 工作日志 / 今日待办三个页面各自只写页头与内容，避免切换页签时宽度漂移。
 */
export default function JournalLayout({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-12">{children}</div>;
}