/**
 * 展示层小工具：时间格式化、短 ID、文本截断。
 */

/** ISO 时间 → 本地「YYYY-MM-DD HH:mm」 */
export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 短 ID：取前 8 位，带省略提示语义 */
export function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

/** 单行截断（按字符数，中文场景足够） */
export function truncateLine(str: string, max: number): string {
  const clean = str.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, Math.max(1, max - 1))}…` : clean;
}
