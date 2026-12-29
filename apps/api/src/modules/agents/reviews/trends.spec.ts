import { describe, expect, it, vi } from 'vitest';
import { addDays } from '../../journal/day.util.js';
import { aggregate, trendPeriod, trendTask } from './trends.js';
import { planningContext } from './planning.js';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';

const period = trendPeriod({ span: '4' }, new Date('2027-01-03T16:00:00Z'));
const entries = Array.from({ length: 8 }, (_, i) => ({
  day: new Date(addDays(period.start, i * 3)), hasLog: true, checkedIn: i % 2 === 0,
  todos: Array.from({ length: i % 2 ? 2 : 6 }, (_, j) => ({ text: '晨跑', done: j === 1 })),
}));
const context = { goals: [], memories: [] };

describe('跨周洞察', () => {
  it('上海周一零点切周，按完整周期对照，拒绝未来与非周日', () => {
    expect(period).toMatchObject({ start: '2026-12-07', end: '2027-01-03', from: '2026-11-09' });
    expect(() => trendPeriod({ span: '12', end: '2099-05-10' })).toThrow();
    expect(() => trendPeriod({ span: '8', end: '2026-12-24' })).toThrow();
  });

  it('同周重复任务只计一次，区分删除和已完成，按任务总数计算比例', () => {
    const day = entries[0].day;
    const result = aggregate(period, [...entries, { ...entries[0], day: new Date(period.from) }],
      [{ day, todo: null }, { day, todo: { done: true } }], new Map(), 'ready');
    expect(result.current).toEqual({ total: 32, done: 8, logs: 8, checkins: 4, adopted: 2, followed: 1, removed: 1 });
    expect(result.previous.total).toBe(6);
    expect(result.observations[0].detail).toContain('50%');
    expect(result.observations[1].weeks).toHaveLength(4);
  });

  it('样本不足不归纳，模型引用必须来自两个有记录的不同周', () => {
    const sparse = aggregate(period, [entries[0]], [], new Map(), 'ready');
    expect(sparse.observations).toEqual([]);
    expect(() => trendTask(sparse, context)).toThrow();
    const task = trendTask(aggregate(period, entries, [], new Map(), 'ready'), context);
    const parse = (weeks: string[]) => task.parse(JSON.stringify({
      summary: '观察', insights: [{ title: '标题', detail: '内容', weeks }],
    }));
    expect(() => parse([period.start, period.start])).toThrow();
    expect(() => parse([period.start, period.from])).toThrow();
    expect(parse([period.start, addDays(period.start, 7)]).insights).toHaveLength(1);
  });

  it('仅采纳已授权经验与进行中的目标，排除私密备注和决策', async () => {
    const goal = { kind: 'goal', title: '跑步', unit: '次', deadline: period.end, target: 3,
      share: true, updates: [{ day: period.start, value: 2, note: '私人备注' }] };
    const memory = { kind: 'memory', title: '方法', body: '早睡', share: true, source: 'manual', weeks: [] };
    const findMany = vi.fn().mockResolvedValue([goal, { ...goal, target: 2 }, memory,
      { ...memory, share: false, body: '不授权' }].map((data) => ({ data })));
    const db = { growthRecord: { findMany } } as unknown as PrismaService;
    expect(await planningContext(db, 'u1')).toEqual({
      memories: ['方法 · 早睡'], goals: [{ title: '跑步', deadline: period.end, progress: '2/3 次' }],
    });
    expect(findMany.mock.calls[0][0].where.userId).toBe('u1');
  });
});
