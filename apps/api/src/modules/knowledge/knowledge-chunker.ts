import { createHash } from 'node:crypto';

/**
 * 知识库切块（纯函数，无 IO，供单测直接消费）。
 *
 * 策略（对应方案 1.x 的口径）：
 * - 按 Markdown 结构切：标题行、代码块、表格各自成原子块，段落按空行分；
 * - 贪心聚合到 ~500 字（单块超限则独立成块），上限 800 字；
 * - 超长块按句子边界再切，相邻块带 ~80 字重叠，避免语义在边界被斩断；
 * - 每块头部拼接来源标题（embedding 时标题语境参与相似度）；
 * - hash 对最终块文本取 SHA-256：索引端以此跳过未变块。
 */

export const CHUNK_TARGET_CHARS = 500;
export const CHUNK_MAX_CHARS = 800;
export const CHUNK_OVERLAP_CHARS = 80;

/** 单个来源参与切块的正文字符上限：与全文索引的截断哲学一致，控制成本与噪声 */
export const CHUNK_SOURCE_LIMIT = 50_000;

export type ChunkDraft = {
  /** 块序号，从 0 起，参与 (scope, sourceType, sourceId, chunkIndex) 唯一键 */
  index: number;
  /** 块文本（含标题前缀），即送去 embedding 的文本 */
  content: string;
  /** content 的 SHA-256（hex） */
  hash: string;
};

export function hashText(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** 把正文拆成不可再分的原子段：代码块 / 标题行 / 表格块 / 普通段落 / 空行丢弃 */
function splitAtoms(body: string): string[] {
  const atoms: string[] = [];
  const lines = body.split(/\r?\n/);
  let buffer: string[] = [];
  let inCode = false;

  const flush = () => {
    if (buffer.length > 0) {
      atoms.push(buffer.join('\n').trim());
      buffer = [];
    }
  };

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      // 代码块整体成原子（含围栏行）：不切断，也不与前后段落合并
      if (inCode) {
        buffer.push(line);
        flush();
        inCode = false;
      } else {
        flush();
        inCode = true;
        buffer.push(line);
      }
      continue;
    }
    if (inCode) {
      buffer.push(line);
      continue;
    }
    // 标题行与表格行自成边界：先结束当前段落，再单独成原子
    if (/^#{1,6}\s/.test(line) || /^\s*\|/.test(line)) {
      flush();
      atoms.push(line.trim());
      continue;
    }
    if (line.trim() === '') {
      flush();
      continue;
    }
    buffer.push(line);
  }
  // 未闭合围栏（正文截断时可能出现）：把残留连代码块一起收尾
  flush();
  return atoms.filter((atom) => atom.length > 0);
}

/** 超长原子按句子边界滑窗切，块间保留 CHUNK_OVERLAP_CHARS 重叠 */
function splitOversized(atom: string): string[] {
  if (atom.length <= CHUNK_MAX_CHARS) return [atom];
  const parts: string[] = [];
  let cursor = 0;
  while (cursor < atom.length) {
    let end = Math.min(cursor + CHUNK_MAX_CHARS, atom.length);
    if (end < atom.length) {
      // 在窗口尾部 20% 内找最近的句子/换行边界，找不到就硬切
      const window = atom.slice(cursor + Math.floor(CHUNK_MAX_CHARS * 0.8), end);
      const match = window.match(/[。！？；.\n](?!.*[。！？；.\n])/s);
      if (match && match.index !== undefined) {
        end = cursor + Math.floor(CHUNK_MAX_CHARS * 0.8) + match.index + 1;
      }
    }
    parts.push(atom.slice(cursor, end));
    if (end >= atom.length) break;
    cursor = Math.max(end - CHUNK_OVERLAP_CHARS, cursor + 1);
  }
  return parts;
}

/**
 * 对单个来源（一篇文章 / 一天日志 / 一条便笺）切块。
 *
 * 空正文只产出一个「纯标题」块，让标题本身可被语义命中；
 * 标题与正文都为空时返回 []（调用方按空结果清理该来源的全部块）。
 */
export function chunkSource(title: string, body: string): ChunkDraft[] {
  const cleanTitle = title.trim();
  const cleanBody = body.trim().slice(0, CHUNK_SOURCE_LIMIT);
  if (!cleanTitle && !cleanBody) return [];

  // 标题前缀参与每块文本，让「文章标题 + 段落」一起进入 embedding
  const prefix = cleanTitle ? `${cleanTitle}\n` : '';

  const pieces: string[] = [];
  for (const atom of splitAtoms(cleanBody)) {
    pieces.push(...splitOversized(atom));
  }
  if (pieces.length === 0) {
    // 无正文（或正文全空）：标题独占一块
    const content = cleanTitle;
    return [{ index: 0, content, hash: hashText(content) }];
  }

  // 贪心聚合：合到接近 TARGET；超过 MAX 的组合直接另起一块
  const chunks: string[] = [];
  let current = '';
  for (const piece of pieces) {
    if (current && current.length + 1 + piece.length > CHUNK_TARGET_CHARS) {
      chunks.push(current);
      current = piece;
    } else {
      current = current ? `${current}\n${piece}` : piece;
    }
    // 单 piece 可能已达 MAX（splitOversized 的产物），不会再超
    if (current.length >= CHUNK_TARGET_CHARS) {
      chunks.push(current);
      current = '';
    }
  }
  if (current) chunks.push(current);

  return chunks.map((content, index) => {
    const full = `${prefix}${content}`;
    return { index, content: full, hash: hashText(full) };
  });
}
