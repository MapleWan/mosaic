/**
 * 日历日 → UTC 区间的换算。
 *
 * 站内口径统一是 Asia/Shanghai（与每日记录、web 的 DISPLAY_TIME_ZONE 一致），
 * 而库里存的是时间戳（UTC）。于是「某一天发生了哪些改动」必须先算出那一天的
 * UTC 区间，再拿它去过滤 updatedAt / publishedAt。
 *
 * 独立成文件而不是复用 journal/day.util.ts：journal 是 bounded module，
 * posts 等模块按日统计时若 import 它的私有工具就形成了隐式的模块耦合。
 */

export const APP_TIME_ZONE = 'Asia/Shanghai';

/**
 * Asia/Shanghai 全年固定 UTC+8（无夏令时）。
 * 用固定偏移而不是 Intl 逐日推算：偏移固定时区间边界可以精确到毫秒，
 * 而 Intl 只能给出墙上时钟，还得再反推一次时刻，两次转换之间最容易出现差一天。
 */
const ZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type DayRange = {
  /** 当天 00:00（Asia/Shanghai）对应的 UTC 时刻 */
  start: Date;
  /** 次日 00:00（Asia/Shanghai）对应的 UTC 时刻，区间右开 */
  end: Date;
};

/** 把 YYYY-MM-DD 解析成 UTC 零点；非法日期（如 2 月 30 日）返回 null */
export function parseUtcDay(day: string): Date | null {
  if (!DAY_PATTERN.test(day)) {
    return null;
  }
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth));
  // 回环校验：Date 会把 2026-02-30 自动进位到 3 月，必须拒绝
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== dayOfMonth
  ) {
    return null;
  }
  return date;
}

/** 某个日历日在 Asia/Shanghai 口径下的 UTC 区间 [start, end)；日期非法返回 null */
export function dayRangeInZone(day: string): DayRange | null {
  const midnight = parseUtcDay(day);
  if (!midnight) {
    return null;
  }
  const start = new Date(midnight.getTime() - ZONE_OFFSET_MS);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

/** 判断某个时刻是否落在给定日历日内（Asia/Shanghai 口径） */
export function isInDayRange(moment: Date | null, range: DayRange): boolean {
  if (!moment) {
    return false;
  }
  const time = moment.getTime();
  return time >= range.start.getTime() && time < range.end.getTime();
}

/**
 * 「今天」（Asia/Shanghai 口径）的 YYYY-MM-DD。
 *
 * 用固定偏移而不是 Intl：偏移固定时可以直接从 UTC 时刻反推日历日，
 * 避免格式化再解析的一次往返。
 */
export function todayInAppZone(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + ZONE_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(
    shifted.getUTCDate(),
  ).padStart(2, '0')}`;
}
