import { describe, expect, it } from 'vitest';
import {
  duplicateReason,
  findDuplicatePost,
  importDayKey,
  isDuplicatePost,
  normalizeImportTitle,
} from './import-duplicate.util.js';

describe('normalizeImportTitle', () => {
  it('去首尾空白、压缩内部空白、转小写', () => {
    expect(normalizeImportTitle('  Hello   World  ')).toBe('hello world');
  });
});

describe('importDayKey', () => {
  it('Date 按东八区日历日取 key', () => {
    // 2024-03-04T16:00:00Z = 东八区 2024-03-05 00:00
    expect(importDayKey(new Date('2024-03-04T16:00:00.000Z'))).toBe('2024-03-05');
  });

  it('字符串取日期部分', () => {
    expect(importDayKey('2024-03-05')).toBe('2024-03-05');
    expect(importDayKey('2024-03-05T23:59:59+08:00')).toBe('2024-03-05');
  });

  it('null / 空值返回 null', () => {
    expect(importDayKey(null)).toBeNull();
    expect(importDayKey(undefined)).toBeNull();
    expect(importDayKey('')).toBeNull();
  });
});

describe('isDuplicatePost', () => {
  it('同标题 + 同一天不同时间视为重复', () => {
    expect(
      isDuplicatePost(
        { title: 'Hello', publishedAt: '2024-03-05' },
        { title: ' hello ', publishedAt: new Date('2024-03-05T23:00:00+08:00') },
      ),
    ).toBe(true);
  });

  it('同标题但日期不同不重复', () => {
    expect(
      isDuplicatePost(
        { title: 'Hello', publishedAt: '2024-03-05' },
        { title: 'Hello', publishedAt: '2024-03-06' },
      ),
    ).toBe(false);
  });

  it('标题不同即不重复', () => {
    expect(
      isDuplicatePost(
        { title: 'Hello', publishedAt: '2024-03-05' },
        { title: 'Hello 2', publishedAt: '2024-03-05' },
      ),
    ).toBe(false);
  });

  it('都无日期时同标题视为重复', () => {
    expect(
      isDuplicatePost({ title: 'Same', publishedAt: null }, { title: 'same', publishedAt: null }),
    ).toBe(true);
  });

  it('一方有日期一方无日期不重复', () => {
    expect(
      isDuplicatePost({ title: 'Same', publishedAt: null }, { title: 'Same', publishedAt: '2024-03-05' }),
    ).toBe(false);
  });
});

describe('findDuplicatePost', () => {
  const existing = [
    { title: 'Alpha', publishedAt: new Date('2024-03-05T10:00:00+08:00') },
    { title: 'Beta', publishedAt: null },
  ];

  it('返回命中的已有记录', () => {
    const hit = findDuplicatePost(existing, { title: 'alpha', publishedAt: '2024-03-05' });
    expect(hit?.title).toBe('Alpha');
  });

  it('无命中返回 null', () => {
    expect(findDuplicatePost(existing, { title: 'Gamma', publishedAt: '2024-03-05' })).toBeNull();
  });
});

describe('duplicateReason', () => {
  it('有日期时带上日期说明', () => {
    expect(duplicateReason({ title: 'A', publishedAt: '2024-03-05' })).toContain('2024-03-05');
  });

  it('无日期时说明未设置发布时间', () => {
    expect(duplicateReason({ title: 'A', publishedAt: null })).toContain('未设置发布时间');
  });
});
