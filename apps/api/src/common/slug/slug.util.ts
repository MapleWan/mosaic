import { randomBytes } from 'node:crypto';
import { pinyin } from 'pinyin-pro';

/** 与 shared SlugSchema 的上限保持一致 */
export const SLUG_MAX_LENGTH = 120;

/** 顺序探测的最大次数，超过则用随机 slug 兜底 */
const MAX_SLUG_ATTEMPTS = 100;

function trimDashes(value: string): string {
  return value.replace(/^-+/, '').replace(/-+$/, '');
}

/**
 * 把任意文本压成 slug 允许的字符集（小写字母 / 数字 / 单连字符）。
 * 压不出内容时返回 null，由调用方决定回退策略。
 */
export function normalizeSlug(raw: string): string | null {
  const compacted = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

  const result = trimDashes(trimDashes(compacted).slice(0, SLUG_MAX_LENGTH));
  return result.length > 0 ? result : null;
}

/**
 * 名称 → slug：中文先经 pinyin-pro 转写为无声调拼音，再压成小写连字符。
 * pinyin-pro 的 nonZh: 'consecutive' 保证连续非中文片段整体保留（如 "React 19"）。
 */
export function slugifyName(name: string): string | null {
  const transliterated = pinyin(name, { toneType: 'none', nonZh: 'consecutive' });
  return normalizeSlug(transliterated);
}

/** 随机 slug：8 位十六进制后缀，用于转写失败或极端冲突场景 */
export function randomSlug(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString('hex')}`;
}

/** 文章 slug：标题转写失败（纯标点 / emoji）时回退 `post-xxxxxxxx` */
export function slugifyTitle(title: string): string {
  return slugifyName(title) ?? randomSlug('post');
}

/** 截断到上限，并避免切断后留下尾随连字符 */
export function clampSlug(value: string, maxLength: number = SLUG_MAX_LENGTH): string {
  if (value.length <= maxLength) {
    return trimDashes(value);
  }
  return trimDashes(value.slice(0, maxLength));
}

/** 第 attempt 次候选：1 → base，2 → base-2，3 → base-3 …… */
export function withSlugSuffix(base: string, attempt: number): string {
  if (attempt <= 1) {
    return clampSlug(base);
  }

  const suffix = `-${attempt}`;
  return `${clampSlug(base, SLUG_MAX_LENGTH - suffix.length)}${suffix}`;
}

/**
 * 在同空间内顺序探测可用的 slug（hello → hello-2 → hello-3）。
 * 100 次仍冲突时退回随机 slug，由数据库唯一约束做最终兜底。
 */
export async function findAvailableSlug(
  base: string,
  isTaken: (candidate: string) => Promise<boolean>,
): Promise<string> {
  for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt += 1) {
    const candidate = withSlugSuffix(base, attempt);
    if (!(await isTaken(candidate))) {
      return candidate;
    }
  }

  return randomSlug('post');
}
