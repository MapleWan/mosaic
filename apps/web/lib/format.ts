/**
 * 展示层格式化工具。无业务逻辑，纯函数，服务端与浏览器通用。
 *
 * 时区固定为 Asia/Shanghai（站点单机单时区，见计划 §15）：
 * RSC 在容器里按 UTC 运行、浏览器按访客系统时区运行，若直接用 date-fns 的
 * `format`（隐式本地时区），同一篇文章的日期在两端的输出会差几个小时，
 * 水合前后还会闪一次。这里统一用 `Intl.DateTimeFormat` 指定 timeZone，
 * 再按 token 渲染，两端结果完全一致，也不引入新依赖。
 */
import { formatDistanceToNow, isValid, parseISO } from "date-fns";
import { zhCN } from "date-fns/locale";

/** 全站展示时区，只有改站点定位时才需要动 */
export const DISPLAY_TIME_ZONE = "Asia/Shanghai";

export const DEFAULT_DATE_PATTERN = "yyyy年M月d日";
export const DEFAULT_DATETIME_PATTERN = "yyyy年M月d日 HH:mm";

function toDate(input: string | number | Date): Date | null {
  if (input instanceof Date) return isValid(input) ? input : null;
  if (typeof input === "number") {
    const date = new Date(input);
    return isValid(date) ? date : null;
  }
  if (!input) return null;
  const date = parseISO(input);
  return isValid(date) ? date : null;
}

/** 时区部件：全部是字符串，避免 2 月 30 日之类的回绕 */
type ZonedParts = {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
};

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = partsFormatters.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  partsFormatters.set(timeZone, formatter);
  return formatter;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = partsFormatter(timeZone).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "0";
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

/** 支持的 token 与 date-fns 常用写法一致：yyyy / MM|M / dd|d / HH|H / mm|m / ss|s */
const TOKEN_PATTERN = /yyyy|MM|M|dd|d|HH|H|mm|m|ss|s/g;

function renderPattern(pattern: string, parts: ZonedParts): string {
  const table: Record<string, string> = {
    yyyy: parts.year,
    MM: parts.month,
    M: String(Number(parts.month)),
    dd: parts.day,
    d: String(Number(parts.day)),
    HH: parts.hour,
    H: String(Number(parts.hour)),
    mm: parts.minute,
    m: String(Number(parts.minute)),
    ss: parts.second,
    s: String(Number(parts.second)),
  };
  return pattern.replace(TOKEN_PATTERN, (token) => table[token] ?? token);
}

/** `2026-11-30` → `2026年11月30日`（按 Asia/Shanghai 渲染，RSC 与浏览器一致） */
export function formatDate(
  input: string | number | Date | null | undefined,
  pattern: string = DEFAULT_DATE_PATTERN,
  fallback = "—",
): string {
  const date = input == null ? null : toDate(input);
  if (!date) return fallback;
  return renderPattern(pattern, zonedParts(date, DISPLAY_TIME_ZONE));
}

export function formatDateTime(
  input: string | number | Date | null | undefined,
  pattern: string = DEFAULT_DATETIME_PATTERN,
  fallback = "—",
): string {
  return formatDate(input, pattern, fallback);
}

/** 相对时间：`3 天前` / `大约 2 小时前` */
export function formatRelative(
  input: string | number | Date | null | undefined,
  options: { addSuffix?: boolean } = { addSuffix: true },
  fallback = "—",
): string {
  const date = input == null ? null : toDate(input);
  if (!date) return fallback;
  return formatDistanceToNow(date, { locale: zhCN, ...options });
}

/** 阅读时长：`约 5 分钟` */
export function formatReadingTime(minutes: number): string {
  const value = Number.isFinite(minutes) ? Math.max(1, Math.round(minutes)) : 1;
  return `约 ${value} 分钟`;
}

/** 数字：1234 → `1,234`；12000 → `1.2万` */
export function formatNumber(value: number, options: { compact?: boolean } = {}): string {
  if (!Number.isFinite(value)) return "—";
  if (options.compact || Math.abs(value) >= 10_000) {
    return new Intl.NumberFormat("zh-CN", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  }
  return new Intl.NumberFormat("zh-CN").format(value);
}

/** 字节：1536 → `1.5 KB` */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

/** 文章发布时间的展示：有发布用发布，否则用创建 */
export function formatPostDate(post: {
  publishedAt?: string | null;
  createdAt: string;
}): string {
  return formatDate(post.publishedAt ?? post.createdAt);
}
