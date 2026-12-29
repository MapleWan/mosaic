import type { ReactNode } from "react";

import { SettingsNav } from "@/components/settings/settings-nav";

type SettingsHeaderProps = {
  /** 眉标固定 "Settings / Xxx" 格式，四个 tab 同一层级 */
  eyebrow: string;
  title: string;
  description: string;
  /** 标题块右侧的操作位（如「查看公开主页」），可缺省 */
  action?: ReactNode;
};

/**
 * 设置区页头：眉标 + 大标题 + 说明 + 可选操作，下面紧跟 tab 导航。
 *
 * 四个设置页共用这一份结构——之前「个人资料」用一块 glass-panel 卡片当页头、
 * 另外三页是裸文本，切 tab 时标题区整体换形态，看起来像四个不同系统的页面。
 */
export function SettingsHeader({ eyebrow, title, description, action }: SettingsHeaderProps) {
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
        <SettingsNav />
      </div>
    </>
  );
}
