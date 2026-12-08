/**
 * 日历日（YYYY-MM-DD）的展示工具。
 *
 * 不走 Date + 时区格式化：`new Date("2026-12-08")` 与 date-fns 的 parseISO 都按
 * 运行环境时区解析，在 UTC+13 之类的时区再按 Asia/Shanghai 渲染会整体差一天。
 * 这里把 day 当纯字符串拆解，星期用 UTC 零点计算，服务端与浏览器结果完全一致。
 */
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

type DayParts = {
  year: string;
  month: string;
  day: string;
  weekday: string;
};

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDayParts(day: string): DayParts | null {
  const match = DAY_PATTERN.exec(day);
  if (!match) return null;

  // 只用来取星期：UTC 零点不涉及任何时区偏移
  const stamp = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(stamp.getTime())) return null;

  return {
    year: match[1],
    month: String(Number(match[2])),
    day: String(Number(match[3])),
    weekday: WEEKDAYS[stamp.getUTCDay()],
  };
}

/** `2026-12-08` → `2026年12月8日` */
export function formatDayLabel(day: string): string {
  const parts = parseDayParts(day);
  return parts ? `${parts.year}年${parts.month}月${parts.day}日` : day;
}

/** `2026-12-08` → `12月8日` */
export function formatDayShort(day: string): string {
  const parts = parseDayParts(day);
  return parts ? `${parts.month}月${parts.day}日` : day;
}

/** `2026-12-08` → `周二` */
export function weekdayLabel(day: string): string {
  return parseDayParts(day)?.weekday ?? "";
}

/**
 * 是否是真实存在的日历日。
 * `2026-02-30` 会被 Date 溢出成 3 月 2 日而不是报错，所以要回写比对。
 */
export function isRealDay(day: string): boolean {
  if (!DAY_PATTERN.test(day)) return false;
  const stamp = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(stamp.getTime()) && stamp.toISOString().slice(0, 10) === day;
}

/** 日历日加减：按 UTC 计算，不受运行环境时区影响 */
export function shiftDay(day: string, delta: number): string {
  if (!isRealDay(day)) return day;
  const stamp = new Date(`${day}T00:00:00Z`);
  stamp.setUTCDate(stamp.getUTCDate() + delta);
  return stamp.toISOString().slice(0, 10);
}
