/**
 * 导入判重：标题归一后相同，且「文章日」相同（忽略时间；都没日期也算同日）。
 * 日期统一按东八区日历日比较，避免 UTC 存储跨日导致的误判。
 */
export interface PostIdentity {
  title: string;
  publishedAt: Date | string | null;
}

const DAY_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 标题归一：去首尾空白、压缩内部空白、转小写 */
export function normalizeImportTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** 文章日 key：Date → 东八区 YYYY-MM-DD；字符串取前 10 位或按可解析日期处理 */
export function importDayKey(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const matched = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
    if (matched) {
      return matched[1];
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : importDayKey(parsed);
  }
  if (Number.isNaN(value.getTime())) {
    return null;
  }
  return new Date(value.getTime() + DAY_OFFSET_MS).toISOString().slice(0, 10);
}

export function isDuplicatePost(candidate: PostIdentity, existing: PostIdentity): boolean {
  if (normalizeImportTitle(candidate.title) !== normalizeImportTitle(existing.title)) {
    return false;
  }
  return importDayKey(candidate.publishedAt) === importDayKey(existing.publishedAt);
}

export function findDuplicatePost<T extends PostIdentity>(
  existing: readonly T[],
  candidate: PostIdentity,
): T | null {
  return existing.find((post) => isDuplicatePost(candidate, post)) ?? null;
}

export function duplicateReason(candidate: PostIdentity): string {
  const day = importDayKey(candidate.publishedAt);
  return day
    ? `目标空间已存在同名且同日（${day}）的文章`
    : '目标空间已存在同名且未设置发布时间的文章';
}
