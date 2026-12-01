import { describe, expect, it } from 'vitest';
import {
  applyAutosave,
  isAutosaveConflict,
  parseAutosaveUpdatedAt,
  pickAutosaveFields,
  type AutosaveStore,
} from './autosave.util.js';

const STORED = new Date('2026-03-04T05:06:07.000Z');

describe('isAutosaveConflict', () => {
  it('时间一致 → 无冲突', () => {
    expect(isAutosaveConflict(STORED, STORED.toISOString())).toBe(false);
  });

  it('带时区偏移的同一天时间串也能正确比较', () => {
    // 2026-03-04T13:06:07+08:00 与 05:06:07Z 是同一时刻
    expect(isAutosaveConflict(STORED, '2026-03-04T13:06:07+08:00')).toBe(false);
  });

  it('差 1 秒 → 冲突', () => {
    expect(isAutosaveConflict(STORED, '2026-03-04T05:06:08.000Z')).toBe(true);
  });

  it('客户端时间更早 → 冲突（其它窗口已写入）', () => {
    expect(isAutosaveConflict(STORED, '2026-03-04T05:06:06.000Z')).toBe(true);
  });

  it('非法时间串一律视为冲突，避免覆盖更新内容', () => {
    expect(isAutosaveConflict(STORED, 'not-a-date')).toBe(true);
  });
});

describe('pickAutosaveFields', () => {
  it('只挑出显式传入的字段', () => {
    expect(pickAutosaveFields({ contentMd: 'x' })).toEqual(['contentMd']);
    expect(pickAutosaveFields({ title: 't', summary: 's' })).toEqual(['title', 'summary']);
    expect(pickAutosaveFields({})).toEqual([]);
  });

  it('空字符串也算显式传入（允许清空摘要 / 正文）', () => {
    expect(pickAutosaveFields({ summary: '', contentMd: '' })).toEqual(['summary', 'contentMd']);
  });
});

describe('parseAutosaveUpdatedAt', () => {
  it('合法时间串（含时区偏移）解析为同一时刻', () => {
    expect(parseAutosaveUpdatedAt('2026-03-04T13:06:07+08:00')?.toISOString()).toBe(
      '2026-03-04T05:06:07.000Z',
    );
  });

  it('非法时间串返回 null（由调用方按冲突处理）', () => {
    expect(parseAutosaveUpdatedAt('not-a-date')).toBeNull();
  });
});

/** 内存假 store：updateMany 带条件更新，模拟 Prisma 的原子语义与 @updatedAt */
function createStore(initial: { id: string; contentMd: string; updatedAt: Date }) {
  const row = { ...initial };
  const store: AutosaveStore & { row: typeof row } = {
    row,
    async updateMany({ where, data }) {
      if (where.id !== row.id || where.updatedAt.getTime() !== row.updatedAt.getTime()) {
        return { count: 0 };
      }
      if (typeof data.contentMd === 'string') {
        row.contentMd = data.contentMd;
      }
      // 模拟 Prisma @updatedAt：每次成功写入都刷新时间戳
      row.updatedAt = new Date(row.updatedAt.getTime() + 1000);
      return { count: 1 };
    },
    async findUnique({ where }) {
      return where.id === row.id ? { updatedAt: new Date(row.updatedAt) } : null;
    },
  };
  return store;
}

describe('applyAutosave：条件 updateMany 原子乐观锁', () => {
  const BASE = new Date('2026-03-04T05:06:07.000Z');

  it('updatedAt 一致 → 写入成功并返回新的 updatedAt', async () => {
    const store = createStore({ id: 'post_1', contentMd: 'old', updatedAt: BASE });
    const result = await applyAutosave(store, 'post_1', BASE, { contentMd: 'new' });

    expect(result.ok).toBe(true);
    expect(store.row.contentMd).toBe('new');
    if (result.ok) {
      expect(result.updatedAt.getTime()).toBe(BASE.getTime() + 1000);
    }
  });

  it('并发两次基于同一 updatedAt 的写入 → 必须一成一败，后写者不覆盖', async () => {
    const store = createStore({ id: 'post_1', contentMd: 'old', updatedAt: BASE });

    const [first, second] = await Promise.all([
      applyAutosave(store, 'post_1', BASE, { contentMd: 'from-A' }),
      applyAutosave(store, 'post_1', BASE, { contentMd: 'from-B' }),
    ]);

    const results = [first, second];
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const conflict = results.find((result) => !result.ok);
    expect(conflict).toBeDefined();
    if (conflict && !conflict.ok) {
      expect(conflict.missing).toBe(false);
      if (!conflict.missing) {
        expect(conflict.conflict).toBe(true);
        // 冲突响应里的 latestUpdatedAt 与库内胜者一致
        expect(conflict.latestUpdatedAt.getTime()).toBe(store.row.updatedAt.getTime());
      }
    }
    // 库内内容只能是胜者的值（不存在静默覆盖成后写者）
    expect(['from-A', 'from-B']).toContain(store.row.contentMd);
    const winner = results.findIndex((result) => result.ok);
    expect(store.row.contentMd).toBe(winner === 0 ? 'from-A' : 'from-B');
  });

  it('行不存在 → missing', async () => {
    const store = createStore({ id: 'post_1', contentMd: 'old', updatedAt: BASE });
    const result = await applyAutosave(store, 'post_missing', BASE, { contentMd: 'x' });

    expect(result).toEqual({ ok: false, missing: true });
  });
});
