/**
 * 搜索高亮渲染（纯函数，便于单测）。
 *
 * 安全模型：
 * 1. 数据库用 ts_headline 在**原文**中插入哨兵字符（⟦H⟧ / ⟦/H⟧），原文可能是
 *    用户写的 Markdown / HTML（例如 `<script>alert(1)</script>`）。
 * 2. 服务端必须先对整段文本做 HTML 转义，**再**把哨兵替换为 `<mark>`。
 *    顺序反了就等于把原文里的 HTML 直接透传给前端。
 * 3. 返回值只可能包含 `<mark>` / `</mark>` 两种标签，其余全部是转义后的文本。
 *
 * 注：哨兵使用 ⟦ ⟧ 而非尖括号，转义过程不会改动它们；若正文本身恰好包含
 * 哨兵字面量，最坏结果只是多出一对 mark 标签，不会引入新标签或脚本。
 */

export const HIGHLIGHT_START = '⟦H⟧';
export const HIGHLIGHT_END = '⟦/H⟧';

/**
 * ts_headline 的取文来源（固定 SQL 片段，由 SearchService 用 Prisma.raw 内联）。
 *
 * 摘要里命中关键词时用摘要（更短更可读）；否则回退正文前 1200 字符，
 * 保证「关键词只出现在正文」时仍能产出带哨兵的片段而不是一段无关摘要。
 */
export const HEADLINE_SOURCE_SQL = [
  'CASE',
  "  WHEN p.summary <> '' AND p.summary ILIKE q.pattern THEN p.summary",
  "  WHEN p.content_md <> '' THEN left(p.content_md, 1200)",
  "  WHEN p.summary <> '' THEN p.summary",
  '  ELSE p.title',
  'END',
].join('\n');

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** HTML 转义：先替换 & 再替换其余字符，避免二次转义 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/**
 * 把 ts_headline 结果转成「已转义、仅含 <mark>」的安全 HTML 片段。
 * headline 为空（摘要与正文都为空）时回退标题，保证前端永远有内容可渲染。
 */
export function renderHighlight(
  rawHeadline: string | null | undefined,
  fallbackTitle: string,
): string {
  const source =
    typeof rawHeadline === 'string' && rawHeadline.trim().length > 0
      ? rawHeadline
      : fallbackTitle;

  return escapeHtml(source)
    .split(HIGHLIGHT_START)
    .join('<mark>')
    .split(HIGHLIGHT_END)
    .join('</mark>');
}
