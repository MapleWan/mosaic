/**
 * 待办时间段（当天内的 HH:mm）的展示、解析与排序工具。
 *
 * 服务端组件（时间轴）与浏览器组件（待办列表 / 时间选择器 / 模板弹层）共用，
 * 全部是纯函数：不碰 Date 对象、不带时区，只把 HH:mm 当字符串或分钟数处理。
 */

export type TimeRange = { startTime?: string | null; endTime?: string | null };

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** `09:00` → 540；格式不对返回 null */
export function toMinutes(time: string | null | undefined): number | null {
  if (!time || !TIME_PATTERN.test(time)) return null;
  const [hour, minute] = time.split(":");
  return Number(hour) * 60 + Number(minute);
}

/**
 * 解析用户手输的时刻，宽容到只写小时、四位数字或带冒号都认。
 *
 * `9` → `09:00`、`930` → `09:30`、`0930` / `9:30` → `09:30`；
 * 格式不对或超出范围（小时 > 23、分钟 > 59）返回 null。
 */
export function parseTimeInput(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;

  const withColon = /^(\d{1,2}):(\d{1,2})$/.exec(text);
  const digits = /^(\d{1,4})$/.exec(text);
  if (!withColon && !digits) return null;

  let hour: number;
  let minute: number;
  if (withColon) {
    hour = Number(withColon[1]);
    minute = Number(withColon[2]);
  } else {
    const value = digits![1];
    if (value.length <= 2) {
      hour = Number(value);
      minute = 0;
    } else {
      // 三位当「时十位 + 分」，四位当「时分」
      hour = Number(value.slice(0, value.length - 2));
      minute = Number(value.slice(-2));
    }
  }

  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** 时间段展示：`09:00 – 10:30` / `09:00 起` / `至 10:30`；完全没排时间返回 null */
export function formatTimeRange(startTime?: string | null, endTime?: string | null): string | null {
  if (startTime && endTime) return `${startTime} – ${endTime}`;
  if (startTime) return `${startTime} 起`;
  if (endTime) return `至 ${endTime}`;
  return null;
}

/**
 * 两条待办的时间段是否重叠（即同时进行）。
 *
 * 只有开始时刻的条目按 1 分钟长度算，首尾相接（09:00–10:00 与 10:00–11:00）不算重叠；
 * 没排时间的条目永远不与别人重叠。
 */
export function rangesOverlap(a: TimeRange, b: TimeRange): boolean {
  const startA = toMinutes(a.startTime);
  const startB = toMinutes(b.startTime);
  if (startA === null || startB === null) return false;

  const endA = Math.max(toMinutes(a.endTime) ?? startA, startA + 1);
  const endB = Math.max(toMinutes(b.endTime) ?? startB, startB + 1);
  return startA < endB && startB < endA;
}

type SortableTodo = TimeRange & { sortOrder: number };

/**
 * 时间轴排序：有开始时刻的按时间从早到晚；同一时刻（并行）保持原 sortOrder；
 * 没排时间的整体排在最后，同样保持原顺序。
 */
export function sortTodosByTime<T extends SortableTodo>(todos: readonly T[]): T[] {
  return [...todos].sort((a, b) => {
    const startA = toMinutes(a.startTime);
    const startB = toMinutes(b.startTime);
    if (startA === null && startB === null) return a.sortOrder - b.sortOrder;
    if (startA === null) return 1;
    if (startB === null) return -1;
    if (startA !== startB) return startA - startB;

    const endA = toMinutes(a.endTime) ?? Number.MAX_SAFE_INTEGER;
    const endB = toMinutes(b.endTime) ?? Number.MAX_SAFE_INTEGER;
    if (endA !== endB) return endA - endB;
    return a.sortOrder - b.sortOrder;
  });
}

/* --------------------------- 模板条目草稿 --------------------------- */

/** 模板条目在编辑器里的形态：文本 + 可选时间段（不选时间就是不排时间） */
export type TemplateItemDraft = {
  text: string;
  startTime: string | null;
  endTime: string | null;
};
