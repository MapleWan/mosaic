import { BadRequestException } from '@nestjs/common';
import { MAX_NOTE_ACTIVITY_ITEMS, type Viewer } from '@maple/shared';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { NotesService } from './notes.service.js';

/**
 * listActivity 的回归（生成每日日志的取数口径）：
 * 日历日区间、归属收窄、新建/编辑区分、摘录截断——这四件事错了不会崩，
 * 只会让管家悄悄拿到错日期或别人的素材。
 *
 * 用内存假 Prisma（不依赖数据库），findMany 记录入参并返回预制行。
 */
const OWNER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-owner', username: 'owner' },
};

type FakeRow = {
  id: string;
  content: string;
  color: string;
  pinned: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function makeRow(overrides: Partial<FakeRow> = {}): FakeRow {
  return {
    id: 'n1',
    content: '想起一件小事',
    color: 'plain',
    pinned: false,
    createdAt: new Date('2026-12-11T10:00:00.000Z'),
    updatedAt: new Date('2026-12-12T02:00:00.000Z'),
    ...overrides,
  };
}

function makeService(rows: FakeRow[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const prisma = { stickyNote: { findMany } } as unknown as PrismaService;
  return {
    service: new NotesService(prisma, {
      schedule: () => undefined,
      removeSource: async () => undefined,
    } as unknown as KnowledgeIndexService),
    findMany,
  };
}

// 2026-12-12（Asia/Shanghai）= [2026-12-11T16:00Z, 2026-12-12T16:00Z)
const DAY_START = new Date('2026-12-11T16:00:00.000Z');
const DAY_END = new Date('2026-12-12T16:00:00.000Z');

describe('NotesService.listActivity', () => {
  it('按归属 userId 与当天 UTC 区间收窄，updatedAt 倒序取 limit 条', async () => {
    const { service, findMany } = makeService([]);
    const result = await service.listActivity(OWNER, { day: '2026-12-12', limit: 5 });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-owner', updatedAt: { gte: DAY_START, lt: DAY_END } },
        orderBy: { updatedAt: 'desc' },
        take: 5,
      }),
    );
    expect(result).toEqual({ day: '2026-12-12', items: [] });
  });

  it('createdToday 区分当天新建与更早创建、当天编辑', async () => {
    const { service } = makeService([
      // 当天 09:00（上海 17:00）新建 → createdToday
      makeRow({ id: 'new', createdAt: new Date('2026-12-12T09:00:00.000Z') }),
      // 昨天创建、今天编辑 → 不是 createdToday
      makeRow({ id: 'edited' }),
    ]);
    const result = await service.listActivity(OWNER, { day: '2026-12-12' });

    expect(result.items.map((i) => [i.id, i.createdToday])).toEqual([
      ['new', true],
      ['edited', false],
    ]);
  });

  it('摘录把多行压成一行，超过 160 字截断加省略号', async () => {
    const { service } = makeService([
      makeRow({ id: 'multi', content: '第一行\n  第二行\t带空白' }),
      makeRow({ id: 'long', content: '长'.repeat(200) }),
    ]);
    const result = await service.listActivity(OWNER, { day: '2026-12-12' });

    expect(result.items[0]!.excerpt).toBe('第一行 第二行 带空白');
    expect(result.items[1]!.excerpt).toBe(`${'长'.repeat(160)}…`);
  });

  it('limit 越界被夹到 [1, MAX_NOTE_ACTIVITY_ITEMS]', async () => {
    const { service, findMany } = makeService([]);
    await service.listActivity(OWNER, { day: '2026-12-12', limit: 999 });
    expect(findMany.mock.calls[0]![0]).toMatchObject({ take: MAX_NOTE_ACTIVITY_ITEMS });

    findMany.mockClear();
    await service.listActivity(OWNER, { day: '2026-12-12', limit: 0 });
    expect(findMany.mock.calls[0]![0]).toMatchObject({ take: 1 });
  });

  it('省略 day 时按服务端「今天」取，日期不合法抛 400', async () => {
    const { service, findMany } = makeService([]);
    const result = await service.listActivity(OWNER, {});
    expect(result.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(findMany).toHaveBeenCalled();

    findMany.mockClear();
    // 格式对但不存在的日期（2 月 30 日）
    await expect(service.listActivity(OWNER, { day: '2026-02-30' })).rejects.toThrow(
      BadRequestException,
    );
    expect(findMany).not.toHaveBeenCalled();
  });
});
