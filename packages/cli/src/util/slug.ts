/**
 * 文件名 slug 化工具：把资产标题转为安全的文件/目录名。
 */

/**
 * 把标题 slug 化为文件名安全的字符串。
 *
 * - 保留中英文、数字；
 * - 空白与常见分隔符统一为 '-'；
 * - 去掉文件系统敏感字符（/ \ : * ? " < > |）；
 * - 折叠连续 '-'，去首尾 '-'；
 * - 空结果回退为 fallback。
 *
 * 例："My Rule / v2" → "my-rule-v2"
 */
export function slugify(title: string, fallback = 'untitled'): string {
  const cleaned = title
    .trim()
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/[\s_]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * 生成不冲突的文件名：若 base 已存在于 used 集合，追加 -2 / -3 …
 * @param base 已 slug 化的基础名（不含扩展名）
 * @param extension 扩展名（不含点）
 * @param used 已占用的完整文件名集合
 */
export function uniqueFileName(
  base: string,
  extension: string,
  used: Set<string>,
): string {
  let candidate = `${base}.${extension}`;
  let index = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${index}.${extension}`;
    index += 1;
  }
  used.add(candidate);
  return candidate;
}
