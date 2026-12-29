import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { WeeklyReviewDtoSchema, type Viewer } from '@maple/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';
import type { JournalService } from '../../journal/journal.service.js';
import type { LlmModelConfigService } from '../../llm/llm-model-config.service.js';
import type { SettingsService } from '../../settings/settings.service.js';
import type { AgentRunner } from '../runtime/agent-runner.js';
import { ReviewsService } from './reviews.service.js';

const viewer: Viewer = { authenticated: true, canEdit: true, user: { id: 'u1', username: 'owner' } };
const weekStart = '2026-12-21';
const day = '2026-12-30';
const suggestion = '给文档补充一个例子';
const input = { weekStart, suggestion, day };

function harness() {
  const todo = { userId: 'u1', id: 't1', text: suggestion, done: false };
  const tx = {
    reviewAction: {
      createMany: vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 }),
      update: vi.fn(),
    },
  };
  const prisma = {
    $transaction: vi.fn((work: (transaction: typeof tx) => Promise<void>) => work(tx)),
    weeklyReview: {
      findUnique: vi.fn().mockResolvedValue({
        generatedAt: new Date(), sourceVersion: 'old',
        report: { summary: '本周进展', insights: [], suggestions: [suggestion] },
      }),
      upsert: vi.fn(),
    },
    reviewAction: { findMany: vi.fn().mockResolvedValue([]) },
    dailyEntry: { findMany: vi.fn().mockResolvedValue([]) },
    stickyNote: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    post: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  const append = vi.fn().mockResolvedValue({ entry: { todos: [todo] } });
  const analyze = vi.fn();
  const reviews = new ReviewsService(
    prisma as unknown as PrismaService,
    { appendTodosInTransaction: append } as unknown as JournalService,
    { isAgentsEnabled: async () => false } as unknown as SettingsService,
    {} as LlmModelConfigService,
    { analyze } as unknown as AgentRunner,
  );
  return { reviews, tx, prisma, append, analyze, todo };
}

describe('ReviewsService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T04:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('仅按当前账号读周记录，上周回访显示真实状态，缺失的待办不会误算完成', async () => {
    const { reviews, prisma, todo, analyze } = harness();
    prisma.reviewAction.findMany.mockImplementation(({ where }) =>
      where.weekStart.getTime() === new Date(weekStart).getTime()
        ? [
            { day: new Date(day), suggestion, todo: { ...todo, done: true } },
            { day: new Date(day), suggestion: '已删除', todo: null },
          ]
        : []);
    const result = WeeklyReviewDtoSchema.parse(await reviews.read(viewer));
    expect(result.changed).toBe(true);
    expect(result.ai).toBe('disabled');
    expect(result.actions).toEqual([]);
    expect(result.previousActions.map((a) => a.todo?.done)).toEqual([true, undefined]);
    expect(prisma.post.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ space: { ownerId: 'u1' } }),
    }));
    for (const model of [prisma.stickyNote, prisma.dailyEntry, prisma.reviewAction]) {
      expect(model.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ userId: 'u1' }),
      }));
    }
    expect(analyze).not.toHaveBeenCalled();
  });

  it('不能匿名读取，空周不调用模型或写库', async () => {
    const { reviews, prisma, analyze } = harness();
    await expect(reviews.read({ authenticated: false, canEdit: false })).rejects.toThrow(UnauthorizedException);
    await expect(reviews.generate(viewer, weekStart)).rejects.toThrow(BadRequestException);
    expect(analyze).not.toHaveBeenCalled();
    expect(prisma.weeklyReview.upsert).not.toHaveBeenCalled();
  });

  it('拒绝伪造的建议、已过去的日期和跨周日期', async () => {
    const { reviews, prisma } = harness();
    await expect(reviews.adopt(viewer, { ...input, suggestion: '随意填写' })).rejects.toThrow(ConflictException);
    for (const invalid of ['2026-12-28', '2026-12-32', '2027-01-04']) {
      await expect(reviews.adopt(viewer, { ...input, day: invalid })).rejects.toThrow(BadRequestException);
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('回访与待办在同一事务写入，建议已占位时不重复追加', async () => {
    const { reviews, tx, append } = harness();
    await reviews.adopt(viewer, input);
    await reviews.adopt(viewer, input);
    expect(tx.reviewAction.createMany).toHaveBeenCalledWith({
      data: [{ userId: 'u1', weekStart: new Date(weekStart), suggestion, day: new Date(day) }],
      skipDuplicates: true,
    });
    expect(append).toHaveBeenCalledExactlyOnceWith(tx, 'u1', new Date(day), [{ text: suggestion }]);
    expect(tx.reviewAction.update).toHaveBeenCalledExactlyOnceWith({
      where: { userId_weekStart_suggestion: { userId: 'u1', weekStart: new Date(weekStart), suggestion } },
      data: { todoId: 't1' },
    });
  });
});
