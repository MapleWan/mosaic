import type { ReactNode } from "react";

import { JournalNav } from "@/components/journal/journal-nav";

type JournalHeaderProps = {
  /** 眉标固定 "Journal / Xxx" 格式，三个页面同一层级 */
  eyebrow: string;
  title: string;
  description: string;
  /** 标题块右侧的操作位（如「回到今天」），可缺省 */
  action?: ReactNode;
};

/**
 * 每日记录区页头：眉标 + 大标题 + 说明 + 可选操作，下面紧跟页签导航。
 *
 * 总览 / 工作日志 / 今日待办三个页面共用这一份结构，避免各写一套标题区。
 */
export function JournalHeader({ eyebrow, title, description, action }: JournalHeaderProps) {
  return (
    <>
      <header className="mb-4 flex sm:mb-5 flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
            {eyebrow}
          </p>
          <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
            {title}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            {description}
          </p>
        </div>

        {action ? <div className="shrink-0">{action}</div> : null}
      </header>

      <div className="mb-5 sm:mb-6">
        <JournalNav />
      </div>
    </>
  );
}