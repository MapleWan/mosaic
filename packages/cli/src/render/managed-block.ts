/**
 * 托管块渲染核心。
 *
 * 托管块由一对 HTML 注释标记包裹：
 *   <!-- mosaic:begin -->
 *   ...由 CLI 管理的内容...
 *   <!-- mosaic:end -->
 *
 * 红线：块外内容永不触碰。无论文件是否存在、是否已有托管块，
 * 都只操作标记之间的区域；用户在标记之外手写的内容一律保留。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** 托管块起始标记 */
export const BLOCK_BEGIN = '<!-- mosaic:begin -->';
/** 托管块结束标记 */
export const BLOCK_END = '<!-- mosaic:end -->';
/** 块内自动生成的提示行（提醒用户不要手改） */
const BLOCK_NOTE = '<!-- 本区块由 mosaic sync 自动管理，请勿手动编辑；块外内容不受影响 -->';

/**
 * 读取文件中托管块的内容（不含标记与提示行）。
 * @returns 块内文本；文件不存在或无托管块时返回 null
 */
export function readManagedBlock(filePath: string): string | null {
  if (!existsSync(filePath)) {
    return null;
  }
  const source = readFileSync(filePath, 'utf8');
  return extractBlock(source);
}

/**
 * 检查文件是否已包含托管块。
 */
export function hasManagedBlock(filePath: string): boolean {
  if (!existsSync(filePath)) {
    return false;
  }
  const source = readFileSync(filePath, 'utf8');
  const begin = source.indexOf(BLOCK_BEGIN);
  const end = source.indexOf(BLOCK_END);
  return begin !== -1 && end !== -1 && end > begin;
}

/**
 * 写入托管块（块外内容永不触碰）。
 *
 * 三种情形：
 *   1. 文件不存在：新建文件，写入 begin + note + content + end；
 *   2. 文件存在但无托管块：在文件末尾追加（前置空行分隔）；
 *   3. 文件存在且有托管块：仅替换块内内容，块外原样保留。
 *
 * @returns changed 标记——内容相对磁盘是否发生变化（幂等渲染用）
 */
export function writeManagedBlock(
  filePath: string,
  content: string,
): { changed: boolean } {
  const normalized = normalizeContent(content);
  const block = renderBlock(normalized);

  // 情形 1：文件不存在
  if (!existsSync(filePath)) {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${block}\n`, 'utf8');
    return { changed: true };
  }

  const source = readFileSync(filePath, 'utf8');
  const begin = source.indexOf(BLOCK_BEGIN);
  const end = source.indexOf(BLOCK_END);
  const hasBlock = begin !== -1 && end !== -1 && end > begin;

  // 情形 3：已有托管块，仅替换块内
  if (hasBlock) {
    const before = source.slice(0, begin);
    const after = source.slice(end + BLOCK_END.length);
    const next = `${before}${block}${after}`;
    if (next === source) {
      return { changed: false };
    }
    writeFileSync(filePath, next, 'utf8');
    return { changed: true };
  }

  // 情形 2：无托管块，追加到末尾
  const separator = source.endsWith('\n\n') || source.length === 0
    ? ''
    : source.endsWith('\n')
      ? '\n'
      : '\n\n';
  const next = `${source}${separator}${block}\n`;
  writeFileSync(filePath, next, 'utf8');
  return { changed: true };
}

/* ------------------------------ 内部工具 ------------------------------ */

/** 从源文本中抽取块内内容（去掉 begin/end 标记与紧随的提示行） */
function extractBlock(source: string): string | null {
  const begin = source.indexOf(BLOCK_BEGIN);
  const end = source.indexOf(BLOCK_END);
  if (begin === -1 || end === -1 || end < begin) {
    return null;
  }
  let inner = source.slice(begin + BLOCK_BEGIN.length, end);
  inner = inner.replace(/^\r?\n/, '');
  // 去掉提示行
  if (inner.startsWith(BLOCK_NOTE)) {
    inner = inner.slice(BLOCK_NOTE.length).replace(/^\r?\n/, '');
  }
  return inner.replace(/\n+$/, '');
}

/** 组装完整托管块文本 */
function renderBlock(normalizedContent: string): string {
  if (normalizedContent.length === 0) {
    return `${BLOCK_BEGIN}\n${BLOCK_NOTE}\n${BLOCK_END}`;
  }
  return `${BLOCK_BEGIN}\n${BLOCK_NOTE}\n${normalizedContent}\n${BLOCK_END}`;
}

/** 归一化内容：统一换行、去掉首尾多余空行 */
function normalizeContent(content: string): string {
  const LF = String.fromCharCode(10);
  const CR = String.fromCharCode(13);
  const unified = content.split(CR + LF).join(LF);
  let start = 0;
  let end = unified.length;
  while (start < end && unified[start] === LF) {
    start += 1;
  }
  while (end > start && unified[end - 1] === LF) {
    end -= 1;
  }
  return unified.slice(start, end);
}
