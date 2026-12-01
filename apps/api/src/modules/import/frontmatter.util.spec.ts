import { describe, expect, it } from 'vitest';
import {
  normalizeFrontmatterDate,
  normalizeTags,
  parseImportDate,
  parseMarkdownFile,
  titleFromFileName,
} from './frontmatter.util.js';

describe('titleFromFileName', () => {
  it('去掉 .md / .markdown 后缀', () => {
    expect(titleFromFileName('hello-world.md')).toBe('hello-world');
    expect(titleFromFileName('notes.markdown')).toBe('notes');
  });

  it('带目录时只取文件名', () => {
    expect(titleFromFileName('docs/posts/我的文章.md')).toBe('我的文章');
  });

  it('空文件名回退「未命名」', () => {
    expect(titleFromFileName('.md')).toBe('未命名');
  });
});

describe('normalizeFrontmatterDate', () => {
  it('Date（YAML 日期）取 UTC 日历日', () => {
    expect(normalizeFrontmatterDate(new Date('2024-03-05T00:00:00.000Z'))).toBe('2024-03-05');
  });

  it('字符串保留日期部分（忽略时间）', () => {
    expect(normalizeFrontmatterDate('2024-03-05T18:30:00+08:00')).toBe('2024-03-05');
    expect(normalizeFrontmatterDate('2024-03-05')).toBe('2024-03-05');
  });

  it('无效值返回 null', () => {
    expect(normalizeFrontmatterDate('not-a-date')).toBeNull();
    expect(normalizeFrontmatterDate('')).toBeNull();
    expect(normalizeFrontmatterDate(undefined)).toBeNull();
    expect(normalizeFrontmatterDate(new Date('invalid'))).toBeNull();
  });
});

describe('parseImportDate', () => {
  it('按东八区当天零点解析', () => {
    const date = parseImportDate('2024-03-05');
    expect(date?.toISOString()).toBe('2024-03-04T16:00:00.000Z');
  });

  it('非法格式返回 null', () => {
    expect(parseImportDate('2024/03/05')).toBeNull();
    expect(parseImportDate('')).toBeNull();
  });
});

describe('normalizeTags', () => {
  it('字符串按逗号 / 顿号拆分并去空白', () => {
    expect(normalizeTags('React, NestJS， 数据库、PG')).toEqual(['React', 'NestJS', '数据库', 'PG']);
  });

  it('数组形式去重且保序', () => {
    expect(normalizeTags(['React', ' React ', 'NestJS', ''])).toEqual(['React', 'NestJS']);
  });

  it('非字符串内容忽略', () => {
    expect(normalizeTags([1, null, 'A'])).toEqual(['1', 'A']);
    expect(normalizeTags(undefined)).toEqual([]);
  });
});

describe('parseMarkdownFile', () => {
  it('解析完整 frontmatter（数组 tags）', () => {
    const raw = [
      '---',
      'title: 你好 Maple',
      'date: 2024-03-05',
      'tags: [React, 笔记]',
      'series: 全栈系列',
      'summary: 摘要内容',
      'slug: hello-maple',
      '---',
      '',
      '正文第一段',
    ].join('\n');

    const parsed = parseMarkdownFile('fallback.md', raw);
    expect(parsed.title).toBe('你好 Maple');
    expect(parsed.date).toBe('2024-03-05');
    expect(parsed.tags).toEqual(['React', '笔记']);
    expect(parsed.series).toBe('全栈系列');
    expect(parsed.summary).toBe('摘要内容');
    expect(parsed.slug).toBe('hello-maple');
    expect(parsed.contentMd).toBe('正文第一段');
  });

  it('tags 为字符串时拆分', () => {
    const raw = ['---', 'title: T', 'tags: a, b，c', '---', 'body'].join('\n');
    expect(parseMarkdownFile('t.md', raw).tags).toEqual(['a', 'b', 'c']);
  });

  it('无 title 时取文件名', () => {
    const raw = ['---', 'tags: [x]', '---', 'body'].join('\n');
    const parsed = parseMarkdownFile('我的日记.md', raw);
    expect(parsed.title).toBe('我的日记');
    // 中文标题由 slugifyTitle 转拼音
    expect(parsed.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it('无 frontmatter 时整篇作为正文，标题取文件名', () => {
    const parsed = parseMarkdownFile('plain.md', '# 直接是正文');
    expect(parsed.title).toBe('plain');
    expect(parsed.contentMd).toBe('# 直接是正文');
    expect(parsed.date).toBeNull();
    expect(parsed.tags).toEqual([]);
    expect(parsed.series).toBeNull();
  });

  it('slug 完全无法转写时回退标题转写', () => {
    const raw = ['---', 'title: Hello World', 'slug: "!!!"', '---', 'x'].join('\n');
    expect(parseMarkdownFile('x.md', raw).slug).toBe('hello-world');
  });

  it('frontmatter slug 先压成允许字符集（与文章编辑行为一致）', () => {
    const raw = ['---', 'title: Hello World', 'slug: 非法 Slug!', '---', 'x'].join('\n');
    expect(parseMarkdownFile('x.md', raw).slug).toBe('slug');
  });
});
