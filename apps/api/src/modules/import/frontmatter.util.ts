import matter from 'gray-matter';
import { normalizeSlug, slugifyTitle } from '../../common/slug/slug.util.js';

const MAX_TITLE_LENGTH = 200;
const MAX_SUMMARY_LENGTH = 500;

/** frontmatter 解析结果：date 归一为 YYYY-MM-DD，slug 已按 common/slug 生成 */
export interface ParsedMarkdown {
  title: string;
  date: string | null;
  tags: string[];
  series: string | null;
  summary: string | undefined;
  slug: string;
  contentMd: string;
}

function clampText(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

/** 文件名（可含目录）→ 标题：去掉 .md / .markdown 后缀，空名回退「未命名」 */
export function titleFromFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const withoutExt = base.replace(/\.(md|markdown)$/i, '').trim();
  return clampText(withoutExt.length > 0 ? withoutExt : '未命名', MAX_TITLE_LENGTH);
}

/**
 * frontmatter 的 date 可能是 js-yaml 解析出的 Date，也可能是字符串。
 * 统一取「文章日」YYYY-MM-DD（忽略时间），无效值返回 null。
 */
export function normalizeFrontmatterDate(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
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
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }
  return null;
}

/** YYYY-MM-DD → 东八区当天 00:00 的 Date；非法输入返回 null */
export function parseImportDate(date: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return null;
  }
  const parsed = new Date(`${date}T00:00:00+08:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** tags 支持数组或逗号（中英文 / 顿号）分隔字符串；去空白、去重并保序 */
export function normalizeTags(value: unknown): string[] {
  const raw: string[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string' || typeof item === 'number') {
        raw.push(String(item));
      }
    }
  } else if (typeof value === 'string') {
    raw.push(...value.split(/[,，、]/));
  }

  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of raw) {
    const name = item.trim();
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    tags.push(name);
  }
  return tags;
}

/**
 * 解析单个 Markdown 文件：frontmatter 覆盖 title / date / tags / series / summary / slug。
 * frontmatter 损坏时退化为纯正文导入（标题取文件名），不让单个坏文件拖垮整批预览。
 */
export function parseMarkdownFile(fileName: string, raw: string): ParsedMarkdown {
  let data: Record<string, unknown> = {};
  let body = raw;

  try {
    const parsed = matter(raw);
    if (parsed.data && typeof parsed.data === 'object') {
      data = parsed.data as Record<string, unknown>;
    }
    body = parsed.content;
  } catch {
    data = {};
    body = raw;
  }

  const rawTitle = typeof data.title === 'string' ? data.title.trim() : '';
  const title = clampText(rawTitle.length > 0 ? rawTitle : titleFromFileName(fileName), MAX_TITLE_LENGTH);

  const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
  const series = typeof data.series === 'string' ? data.series.trim() : '';
  const requestedSlug = typeof data.slug === 'string' ? data.slug : '';

  return {
    title,
    date: normalizeFrontmatterDate(data.date),
    tags: normalizeTags(data.tags),
    series: series.length > 0 ? series : null,
    summary: summary.length > 0 ? clampText(summary, MAX_SUMMARY_LENGTH) : undefined,
    slug: normalizeSlug(requestedSlug) ?? slugifyTitle(title),
    contentMd: body.trim(),
  };
}
