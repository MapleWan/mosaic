/**
 * 每日记录的日期工具（纯函数，便于单测）。
 *
 * 时区口径：
 * - 「今天」按 Asia/Shanghai 的墙上时钟判定（与 web 的 DISPLAY_TIME_ZONE 一致），
 *   用户在本地跨零点时打卡与连续天数符合直觉；
 * - 库内 `day` 是 @db.Date 列，读出来是 UTC 零点的时间戳，
 *   因此 dayKey 用 UTC 部件取年月日，避免再被运行环境的时区偏移一天。
 */
export const JOURNAL_TIME_ZONE = 'Asia/Shanghai';

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 按指定时区取「今天」的 YYYY-MM-DD */
export function todayInZone(now: Date, timeZone: string = JOURNAL_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '00';
  return `${read('year')}-${read('month')}-${read('day')}`;
}

/** 把库内 @db.Date 读出的 Date（UTC 零点）转回 YYYY-MM-DD */
export function dayKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 校验并把 YYYY-MM-DD 解析成 UTC 零点的 Date（写入 @db.Date 用）；非法返回 null */
export function parseDay(day: string): Date | null {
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

/** 把 YYYY-MM-DD 平移 delta 天（可为负） */
export function addDays(day: string, delta: number): string {
  const base = parseDay(day);
  if (!base) {
    return day;
  }
  base.setUTCDate(base.getUTCDate() + delta);
  return dayKey(base);
}

/**
 * 连续打卡统计。
 * - current：截至今天（今天未打卡则截至昨天）往前的连续打卡天数；
 * - longest：历史最长连续天数。
 */
export function computeStreak(
  checkedDays: Iterable<string>,
  today: string,
): { current: number; longest: number } {
  const checked = checkedDays instanceof Set ? checkedDays : new Set(checkedDays);

  let current = 0;
  let cursor = checked.has(today) ? today : addDays(today, -1);
  while (checked.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }

  // YYYY-MM-DD 的字典序即时间序
  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of [...checked].sort()) {
    run = previous !== null && addDays(previous, 1) === day ? run + 1 : 1;
    if (run > longest) {
      longest = run;
    }
    previous = day;
  }

  return { current, longest };
}
