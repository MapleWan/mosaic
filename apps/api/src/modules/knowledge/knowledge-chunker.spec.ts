import { describe, expect, it } from 'vitest';
import {
  CHUNK_MAX_CHARS,
  CHUNK_OVERLAP_CHARS,
  CHUNK_SOURCE_LIMIT,
  CHUNK_TARGET_CHARS,
  chunkSource,
  hashText,
} from './knowledge-chunker.js';

describe('chunkSource：基础口径', () => {
  it('标题与正文都为空时返回空数组', () => {
    expect(chunkSource('  ', '   \n  ')).toEqual([]);
  });

  it('空正文只产出一个纯标题块（标题本身可被语义命中）', () => {
    const chunks = chunkSource('只有标题', '');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.content).toBe('只有标题');
    expect(chunks[0]!.index).toBe(0);
  });

  it('每块都带「标题\\n」前缀，hash 是最终块文本的 SHA-256', () => {
    const chunks = chunkSource('我的标题', '第一段内容。\n\n第二段内容。');
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.content.startsWith('我的标题\n')).toBe(true);
      expect(chunk.hash).toBe(hashText(chunk.content));
    }
  });

  it('同样输入产出同样的块与 hash（索引端靠它跳过未变块）', () => {
    const a = chunkSource('T', '正文一段。\n\n正文二段。');
    const b = chunkSource('T', '正文一段。\n\n正文二段。');
    expect(a).toEqual(b);
  });

  it('正文超过源上限时截断，超出部分不参与切块', () => {
    const body = `${'x'.repeat(CHUNK_SOURCE_LIMIT)}ENDMARK`;
    const chunks = chunkSource('', body);
    expect(chunks.some((chunk) => chunk.content.includes('ENDMARK'))).toBe(false);
  });
});

describe('chunkSource：Markdown 结构', () => {
  it('代码块整体成块，围栏行不被拆散', () => {
    const body = '前言。\n\n```ts\nconst a = 1;\nconst b = 2;\n```\n\n后记。';
    const chunks = chunkSource('Code', body);
    const joined = chunks.map((chunk) => chunk.content).join('\n');
    const fenceCount = (joined.match(/```/g) ?? []).length;
    expect(fenceCount).toBe(2);
    // 代码块与其两行代码在同一个块里
    const withFence = chunks.find((chunk) => chunk.content.includes('```ts'));
    expect(withFence?.content).toContain('const a = 1;');
    expect(withFence?.content).toContain('const b = 2;');
  });

  it('短段落会被贪心聚合到一块', () => {
    const chunks = chunkSource('T', '第一段。\n\n第二段。\n\n第三段。');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.content).toContain('第一段。');
    expect(chunks[0]!.content).toContain('第三段。');
  });

  it('聚合到接近目标长度就另起一块', () => {
    const para = '句'.repeat(300);
    const chunks = chunkSource('', `${para}\n\n${para}\n\n${para}`);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_TARGET_CHARS + 301);
    }
  });
});

describe('chunkSource：超长原子', () => {
  it('无句子边界的长文按上限硬切，相邻块保留重叠', () => {
    const body = 'a'.repeat(2000);
    const chunks = chunkSource('', body);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
    }
    // 第一刀 0-800，第二个窗口从 800-OVERLAP 开始
    expect(chunks[1]!.content.length).toBeGreaterThan(0);
    const overlap = chunks[0]!.content.slice(-CHUNK_OVERLAP_CHARS);
    expect(chunks[1]!.content.startsWith(overlap)).toBe(true);
  });

  it('有句子边界时在边界附近收刀，不腰斩句子', () => {
    const sentence = '这是一个足够长的中文句子用来占满窗口剩余的额度。'; // 26 字
    const body = sentence.repeat(Math.ceil((CHUNK_MAX_CHARS * 1.5) / sentence.length));
    const chunks = chunkSource('', body);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(chunk.content.endsWith('。')).toBe(true);
    }
  });
});
