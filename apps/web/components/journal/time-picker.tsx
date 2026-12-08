"use client";

import * as React from "react";
import { ClockIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { parseTimeInput, toMinutes } from "@/lib/journal-time";
import { cn } from "@/lib/utils";

const HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0"));

export type TimePickerProps = {
  /** 当前时刻 HH:mm；null 表示不排时间 */
  value: string | null;
  onChange: (next: string | null) => void;
  /** 未选择时的占位文案 */
  placeholder?: string;
  /** 可选的最早时刻（HH:mm），用于「结束不能早于开始」这类约束 */
  min?: string | null;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
};

type ColumnProps = {
  label: string;
  options: readonly string[];
  selected: string | null;
  isDisabled: (option: string) => boolean;
  onSelect: (option: string) => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
};

/** 一列可滚动选项（小时或分钟） */
function TimeColumn({ label, options, selected, isDisabled, onSelect, scrollRef }: ColumnProps) {
  return (
    <div className="flex flex-col gap-1">
      <p className="px-1 text-[0.65rem] text-muted-foreground">{label}</p>
      <div
        ref={scrollRef}
        className="relative h-44 w-20 overflow-y-auto rounded-lg border border-border/60 bg-background/40"
      >
        {options.map((option) => {
          const active = option === selected;
          const optionDisabled = isDisabled(option);
          return (
            <button
              key={option}
              type="button"
              disabled={optionDisabled}
              data-selected={active ? "true" : undefined}
              onClick={() => onSelect(option)}
              className={cn(
                "w-full rounded-md px-2 py-1.5 text-left font-mono text-sm transition-colors",
                active ? "bg-primary text-primary-foreground" : "hover:bg-accent/60",
                optionDisabled && "cursor-not-allowed opacity-35 hover:bg-transparent",
              )}
            >
              {option}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 当天内的时刻选择器（双列滚轮：小时 + 分钟）。
 *
 * 替代原生 <input type="time">：原生控件各浏览器外观差异大，且只能一格一格敲。
 * 这里点按钮展开两列，选完即用 HH:mm 字符串回传；不排时间传 null。
 * min 用于「结束时刻不能早于开始时刻」——早于 min 的选项直接禁用。
 *
 * 面板顶部另有手动输入框：滚轮适合「大概几点」，输入框适合「精确到分」，
 * 两种方式写进去的值都是同一个 HH:mm 字符串。
 */
export function TimePicker({
  value,
  onChange,
  placeholder = "不排时间",
  min = null,
  className,
  ariaLabel,
  disabled,
}: TimePickerProps) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [draftError, setDraftError] = React.useState<string | null>(null);
  const hourRef = React.useRef<HTMLDivElement>(null);
  const minuteRef = React.useRef<HTMLDivElement>(null);

  const selectedHour = value ? value.slice(0, 2) : null;
  const selectedMinute = value ? value.slice(3, 5) : null;
  const minMinutes = toMinutes(min);
  const minHour = minMinutes === null ? null : Math.floor(minMinutes / 60);

  // 打开时把当前选中项滚到中间；选中小时变化时也重滚，让分钟列跟上
  // （用 scrollTop 手算，避免 scrollIntoView 带动页面滚动）
  React.useEffect(() => {
    if (!open) return;
    setDraft(value ?? "");
    setDraftError(null);
    const raf = requestAnimationFrame(() => {
      for (const ref of [hourRef, minuteRef]) {
        const container = ref.current;
        const active = container?.querySelector<HTMLElement>('[data-selected="true"]');
        if (!container || !active) continue;
        container.scrollTop = active.offsetTop - container.clientHeight / 2 + active.clientHeight / 2;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [open, selectedHour]);

  /** 组合小时与分钟，并抬到 min 之上（小时早于 min 整点时直接禁用该小时） */
  function combine(hour: string, minute: string): string {
    if (minMinutes === null) return `${hour}:${minute}`;
    const total = Number(hour) * 60 + Number(minute);
    if (total >= minMinutes) return `${hour}:${minute}`;
    const clamped = minMinutes;
    return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
  }

  function handleHour(hour: string) {
    onChange(combine(hour, selectedMinute ?? "00"));
  }

  function handleMinute(minute: string) {
    const hour = selectedHour ?? "00";
    const total = Number(hour) * 60 + Number(minute);
    if (minMinutes !== null && total < minMinutes) {
      // 低于下限时改选下界本身（例：下界 09:30，选 09:15 → 落到 09:30）
      onChange(combine(hour, String(minMinutes % 60).padStart(2, "0")));
      return;
    }
    onChange(`${hour}:${minute}`);
    setOpen(false);
  }

  /** 提交手动输入的时刻；格式不对就留在输入框里报错，不静默丢弃 */
  function commitDraft() {
    const parsed = parseTimeInput(draft);
    if (!parsed) {
      setDraftError("请输入 HH:mm 格式的时刻，如 09:30");
      return;
    }
    setDraftError(null);
    onChange(combine(parsed.slice(0, 2), parsed.slice(3, 5)));
    setOpen(false);
  }

  return (
    // 保持默认的 modal（Radix branch layer）：嵌在 Dialog 里时，
    // 关闭 modal 会让 Dialog 的 focus trap 抢走焦点，导致面板一点就关。
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          title={ariaLabel}
          className={cn(
            "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors outline-none",
            "hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
            value ? "font-mono text-foreground" : "text-muted-foreground",
            className,
          )}
        >
          <ClockIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
          {value ?? placeholder}
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-auto gap-2 p-2">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <Input
              value={draft}
              inputMode="numeric"
              placeholder="HH:mm"
              aria-label="手动输入时刻"
              aria-invalid={draftError ? true : undefined}
              className="h-8 w-24 font-mono"
              onChange={(event) => {
                setDraft(event.target.value);
                if (draftError) setDraftError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitDraft();
                }
              }}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="rounded-full"
              onClick={commitDraft}
            >
              确定
            </Button>
          </div>
          {draftError ? (
            <p role="alert" className="px-1 text-[0.65rem] text-destructive">
              {draftError}
            </p>
          ) : (
            <p className="px-1 text-[0.65rem] text-muted-foreground">也可以直接输入时刻</p>
          )}
        </div>

        <div className="flex gap-1.5">
          <TimeColumn
            label="时"
            options={HOURS}
            selected={selectedHour}
            isDisabled={(option) => minHour !== null && Number(option) < minHour}
            onSelect={handleHour}
            scrollRef={hourRef}
          />
          <TimeColumn
            label="分"
            options={MINUTES}
            selected={selectedMinute}
            isDisabled={(option) => {
              if (minMinutes === null || selectedHour === null) return false;
              return Number(selectedHour) * 60 + Number(option) < minMinutes;
            }}
            onSelect={handleMinute}
            scrollRef={minuteRef}
          />
        </div>

        {value && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full rounded-full"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
          >
            <XIcon aria-hidden />
            清除时间
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
