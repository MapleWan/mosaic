import type { Viewer } from '@maple/shared';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { JournalService } from './journal.service.js';

/**
 * createTodos 的落库回归：条目上的 done 要透传为 TodoItem.done，
 * 且 doneAt 由服务端在 done=true 时写入（客户端无权指定时间）。
 */
const OWNER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-owner', username: 'owner' },
};

function makeService() {
  const createMany = vi.fn().mockResolvedValue({ count: 2 });
  const tx = {
    dailyEntry: {
      findUnique: vi.fn().mockResolvedValue({ id: 'entry-1', todos: [] }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        day: new Date('2026-12-17T00:00:00.000Z'),
        contentMd: '',
        checkedIn: false,
        updatedAt: new Date('2026-12-17T02:00:00.000Z'),
        templateId: null,
        todos: [],
      }),
    },
    todoItem: { createMany },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as PrismaService;
  return {
    service: new JournalService(prisma, {
      schedule: () => undefined,
      removeSource: async () => undefined,
    } as unknown as KnowledgeIndexService),
    createMany,
  };
}

describe('JournalService.createTodos', () => {
  it('done=true 的条目落库为已完成并写入 doneAt，未提供的条目保持未完成', async () => {
    const { service, createMany } = makeService();
    await service.createTodos(
      {
        day: '2026-12-17',
        items: [
          { text: '写周报', startTime: '23:00', endTime: '23:30', done: true },
          { text: '晨会' },
        ],
      },
      OWNER,
    );

    const data = (createMany.mock.calls[0]![0] as { data: Array<Record<string, unknown>> }).data;
    expect(data[0]).toMatchObject({
      userId: 'user-owner',
      entryId: 'entry-1',
      text: '写周报',
      startTime: '23:00',
      endTime: '23:30',
      done: true,
      sortOrder: 0,
    });
    expect(data[0]!.doneAt).toBeInstanceOf(Date);
    expect(data[1]).toMatchObject({ text: '晨会', done: false, doneAt: null, sortOrder: 1 });
  });
});

describe('JournalService.claimAutoOpen', () => {
  it('按用户本地日期原子更新，仅首次命中时打开', async () => {
    const updateMany = vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 });
    const service = new JournalService(
      { user: { updateMany } } as unknown as PrismaService,
      {} as KnowledgeIndexService,
    );
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-29T07:59:00Z'));
      expect(await service.claimAutoOpen(OWNER, 'America/Los_Angeles')).toEqual({ open: true });
      const day = new Date('2026-12-28T00:00:00Z');
      expect(updateMany).toHaveBeenCalledWith({
        where: {
          id: OWNER.user!.id,
          journalAutoOpen: true,
          OR: [{ journalOpenedOn: null }, { journalOpenedOn: { lt: day } }],
        },
        data: { journalOpenedOn: day },
      });
      expect(await service.claimAutoOpen(OWNER, 'America/Los_Angeles')).toEqual({ open: false });
      vi.setSystemTime(new Date('2026-12-29T08:00:00Z'));
      updateMany.mockResolvedValueOnce({ count: 1 });
      expect(await service.claimAutoOpen(OWNER, 'America/Los_Angeles')).toEqual({ open: true });
      expect(updateMany.mock.lastCall?.[0].data.journalOpenedOn).toEqual(
        new Date('2026-12-29T00:00:00Z'),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('无效时区不消耗当天机会', async () => {
    const service = new JournalService({} as PrismaService, {} as KnowledgeIndexService);
    await expect(service.claimAutoOpen(OWNER, 'invalid')).rejects.toThrow('无效的时区');
  });
});
