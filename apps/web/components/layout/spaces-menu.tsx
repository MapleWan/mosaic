"use client";

import { SpaceIcon } from "@/components/space-icon";
import * as React from "react";
import Link from "next/link";
import { BoxesIcon, CheckIcon, ChevronDownIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { SpaceDto } from "@maple/shared";

type SpacesMenuProps = {
  spaces: SpaceDto[];
  currentSpace?: SpaceDto;
  defaultSpaceId?: string | null;
  /** 只留立方体图标：给移动端左侧悬浮坞用（那里只有图标位） */
  iconOnly?: boolean;
  /** 下拉往哪边展开：悬浮坞贴着屏幕左边，改成 right 才不会顶出屏幕 */
  side?: "bottom" | "right" | "top";
  mobile?: boolean;
  /** 触发按钮的额外类名：悬浮坞那一档要盖掉 shadcn Button 的默认尺寸 */
  triggerClassName?: string;
  /** 选中某个空间后的回调（悬浮坞据此收起自己） */
  onNavigate?: () => void;
};

/**
 * 「我的空间」切换下拉。
 *
 * 只展示我拥有的空间（canManage）；别人的公共空间不进切换列表，
 * 匿名访客则在 SiteHeader / MobileNavDock 层直接不渲染本入口。
 *
 * iconOnly 形态给移动端左侧悬浮坞用：顶栏那一档要带空间名与箭头，
 * 悬浮坞只有图标位，塞不下文字就只留立方体图标。
 */
export function SpacesMenu({
  spaces,
  currentSpace,
  defaultSpaceId,
  mobile = false,
  iconOnly = false,
  side = "bottom",
  triggerClassName,
  onNavigate,
}: SpacesMenuProps) {
  const content = (
    <DropdownMenuContent
      align="start"
      side={side}
      sideOffset={side === "right" ? 10 : 0}
      className="max-h-[65dvh] w-72 overflow-y-auto"
    >
      <DropdownMenuLabel className="px-2 pb-1 text-[0.65rem] uppercase tracking-[0.18em] text-muted-foreground">
        我的空间
      </DropdownMenuLabel>
      {spaces.length === 0 ? (
        <p className="px-2 pb-2 text-xs text-muted-foreground">
          还没有空间，可在「设置 / 空间管理」里创建。
        </p>
      ) : (
        spaces.map((space) => (
          <DropdownMenuItem
            key={space.id}
            asChild
            className={cn(
              "relative items-start gap-2 py-2",
              space.id === currentSpace?.id && "bg-accent/60 pr-6",
            )}
          >
            <Link
              href={`/${space.slug}`}
              onClick={onNavigate}
              aria-current={space.id === currentSpace?.id ? "page" : undefined}
            >
              <SpaceIcon icon={space.icon} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium">{space.name}</span>
                  {/* 默认空间：首页默认打开的那一个 */}
                  {space.id === defaultSpaceId && (
                    <span className="shrink-0 rounded-full bg-primary/12 px-1.5 py-0.5 text-[0.6rem] text-primary">
                      默认
                    </span>
                  )}
                  {/* 公开 / 私密标记：私密用琥珀色与文章卡私密徽标同调 */}
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-1.5 py-0.5 text-[0.6rem]",
                      space.visibility === "private"
                        ? "border-amber-500/30 text-amber-700 dark:text-amber-300"
                        : "border-border/70 text-muted-foreground",
                    )}
                  >
                    {space.visibility === "private" ? "私密" : "公开"}
                  </span>
                </span>
                {space.description && (
                  <span className="mt-0.5 truncate text-xs text-muted-foreground">
                    {space.description}
                  </span>
                )}
              </span>
              {space.id === currentSpace?.id && (
                <CheckIcon
                  className="absolute right-2 top-1/2 size-4 shrink-0 -translate-y-1/2 text-primary"
                  aria-hidden
                />
              )}
            </Link>
          </DropdownMenuItem>
        ))
      )}
    </DropdownMenuContent>
  );

  if (mobile) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger aria-current={currentSpace ? "page" : undefined}>
          {currentSpace?.icon ? <SpaceIcon icon={currentSpace.icon} /> : <BoxesIcon />}空间
        </DropdownMenuTrigger>
        {content}
      </DropdownMenu>
    );
  }

  if (iconOnly) {
    // 这里不用 shadcn Button：悬浮坞那一档的尺寸由调用方的类名决定，
    // Button 自带的 size-7 / 圆角方形会盖掉坞内的圆形命中区
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={currentSpace ? `我的空间：当前为 ${currentSpace.name}，点击切换` : "我的空间"}
            title={currentSpace ? `我的空间：${currentSpace.name}` : "我的空间"}
            className={cn(triggerClassName)}
          >
            {currentSpace?.icon ? <SpaceIcon icon={currentSpace.icon} /> : <BoxesIcon className="size-4 shrink-0" aria-hidden />}
          </button>
        </DropdownMenuTrigger>
        {content}
      </DropdownMenu>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={currentSpace ? `我的空间：当前为 ${currentSpace.name}，点击切换` : "我的空间"}
          title={currentSpace ? `我的空间：${currentSpace.name}` : "我的空间"}
          className="gap-1.5 rounded-full text-muted-foreground hover:text-foreground"
        >
          {currentSpace?.icon ? <SpaceIcon icon={currentSpace.icon} /> : <BoxesIcon className="size-4 shrink-0" aria-hidden />}
          {/* 空间名 lg 起展示（lg 收窄到 max-w-32 防撑爆，2xl 放宽到 max-w-40）；中间宽度只留图标 + tooltip */}
          <span className="hidden max-w-32 truncate lg:inline 2xl:max-w-40">
            {currentSpace?.name ?? "我的空间"}
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0 opacity-60 transition-transform duration-[var(--motion-standard)] ease-[var(--ease-maple)] data-[state=open]:rotate-180" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      {content}
    </DropdownMenu>
  );
}
