"use client";

import * as React from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { formatDayLabel, isRealDay, shiftDay, weekdayLabel } from "./journal-day";

type DayPickerProps = {
  /** 当前时间轴正在看的那天 */
  day: string;
  /** 服务端给出的今天（Asia/Shanghai），选中它时回到不带参数的当前页 */
  today: string;
};

/**
 * 时间轴的日期选择器：前一天 / 后一天 / 任意日期 / 回到今天。
 *
 * 选中日期写进 URL（`/journal?day=YYYY-MM-DD`）而不是组件状态：
 * 刷新、分享、前进后退都能回到同一天，RSC 侧按参数重新取数。
 */
export function DayPicker({ day, today }: DayPickerProps) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  function go(next: string) {
    if (!isRealDay(next) || next === day) return;
    startTransition(() => {
      router.push(next === today ? "/journal" : `/journal?day=${next}`);
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={pending}
        onClick={() => go(shiftDay(day, -1))}
        title="前一天"
      >
        <ChevronLeftIcon aria-hidden />
        <span className="sr-only">前一天</span>
      </Button>

      <Input
        type="date"
        value={day}
        aria-label="选择日期"
        disabled={pending}
        className="w-40"
        onChange={(event) => go(event.target.value)}
      />

      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={pending}
        onClick={() => go(shiftDay(day, 1))}
        title="后一天"
      >
        <ChevronRightIcon aria-hidden />
        <span className="sr-only">后一天</span>
      </Button>

      {day !== today && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="rounded-full"
          disabled={pending}
          onClick={() => go(today)}
        >
          回到今天
        </Button>
      )}

      {/* 日期全称：窄屏已经写在下方的卡片标题里了，这里不再重复一遍 */}
      <span className="hidden text-xs text-muted-foreground sm:inline">
        {formatDayLabel(day)} {weekdayLabel(day)}
      </span>
    </div>
  );
}
