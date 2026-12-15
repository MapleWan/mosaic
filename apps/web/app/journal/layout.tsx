import type { ReactNode } from "react";

/**
 * 每日记录区统一外壳：容器宽度与上下留白只在这里定义一次。
 * 总览 / 工作日志 / 今日待办三个页面各自只写页头与内容，避免切换页签时宽度漂移。
 *
 * 窄屏底部多留一段：底部居中的快捷坞（便笺 / 智能体）与「回到顶部」是 fixed 浮层，
 * 不留白会直接压住最后一条时间轴条目。
 */
export default function JournalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 pt-10 pb-24 sm:px-6 sm:pt-12 sm:pb-12">
      {children}
    </div>
  );
}