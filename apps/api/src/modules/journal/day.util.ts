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

/**
 * 把用户输入的年 / 年月 / 完整日期前缀（2026、2026-12、2026-12-05）
 * 转成 @db.Date 字段的 [gte, lt) 过滤区间；不是日期前缀返回 null。
 * 供 @ 引用候选检索历史日志日用，避开对日期列做字符串 contains。
 */
export function dayRange(prefix: string): { gte: Date; lt: Date } | null {
  const matched = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(prefix.trim());
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = matched[2] ? Number(matched[2]) : 1;
  const day = matched[3] ? Number(matched[3]) : 1;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const gte = new Date(Date.UTC(year, month - 1, day));
  // 溢出日期（如 02-30）会被 Date.UTC 归月，反查 dayKey 确认没有漂移
  if (matched[3] && dayKey(gte) !== `${matched[1]}-${matched[2]}-${matched[3]}`) return null;
  const lt = matched[3]
    ? new Date(Date.UTC(year, month - 1, day + 1))
    : matched[2]
      ? new Date(Date.UTC(year, month, 1))
      : new Date(Date.UTC(year + 1, 0, 1));
  return { gte, lt };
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
