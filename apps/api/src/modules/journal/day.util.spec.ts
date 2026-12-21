import { describe, expect, it } from 'vitest';
import { addDays, computeStreak, dayKey, dayRange, parseDay, todayInZone } from './day.util.js';

describe('todayInZone', () => {
  it('按 Asia/Shanghai 判定今天：UTC 前一天 16:00 之后已是次日', () => {
    // 2026-12-07T16:30:00Z = 上海 2026-12-08 00:30
    expect(todayInZone(new Date('2026-12-07T16:30:00.000Z'))).toBe('2026-12-08');
  });

  it('上海零点前仍是当天', () => {
    // 2026-12-07T15:59:59Z = 上海 2026-12-07 23:59:59
    expect(todayInZone(new Date('2026-12-07T15:59:59.000Z'))).toBe('2026-12-07');
  });

  it('可指定其它时区', () => {
    expect(todayInZone(new Date('2026-12-07T16:30:00.000Z'), 'UTC')).toBe('2026-12-07');
  });
});

describe('dayKey', () => {
  it('取 UTC 部件（@db.Date 读出的是 UTC 零点）', () => {
    expect(dayKey(new Date('2026-12-08T00:00:00.000Z'))).toBe('2026-12-08');
  });
});

describe('parseDay', () => {
  it('合法日期 → UTC 零点', () => {
    expect(parseDay('2026-12-08')?.toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  it('格式不对 → null', () => {
    expect(parseDay('2026/12/08')).toBeNull();
    expect(parseDay('2026-1-8')).toBeNull();
    expect(parseDay('not-a-day')).toBeNull();
  });

  it('不存在的日期（会被 Date 自动进位）→ null', () => {
    expect(parseDay('2026-02-30')).toBeNull();
    expect(parseDay('2026-13-01')).toBeNull();
  });
});

describe('addDays', () => {
  it('跨月 / 跨年 / 负数', () => {
    expect(addDays('2026-12-08', 1)).toBe('2026-12-09');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29'); // 闰年
  });

  it('非法输入原样返回', () => {
    expect(addDays('bad', 1)).toBe('bad');
  });
});

describe('dayRange', () => {
  it('完整日期 → 单日区间 [day, day+1)', () => {
    const range = dayRange('2026-12-08');
    expect(range?.gte.toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(range?.lt.toISOString()).toBe('2026-12-09T00:00:00.000Z');
  });

  it('年月 → 整月区间；跨年边界', () => {
    const range = dayRange('2026-12');
    expect(range?.gte.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(range?.lt.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('年份 → 全年区间', () => {
    const range = dayRange('2026');
    expect(range?.gte.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(range?.lt.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('溢出日期 / 非法月份 / 非日期输入 → null', () => {
    expect(dayRange('2026-02-30')).toBeNull();
    expect(dayRange('2026-13')).toBeNull();
    expect(dayRange('login')).toBeNull();
  });
});

describe('computeStreak', () => {
  const today = '2026-12-08';

  it('今天已打卡：数到今天', () => {
    const result = computeStreak(['2026-12-06', '2026-12-07', '2026-12-08'], today);
    expect(result.current).toBe(3);
    expect(result.longest).toBe(3);
  });

  it('今天未打卡：从昨天往前数', () => {
    expect(computeStreak(['2026-12-06', '2026-12-07'], today).current).toBe(2);
  });

  it('中间断一天则当前连续中断', () => {
    expect(computeStreak(['2026-12-05', '2026-12-06', '2026-12-08'], today).current).toBe(1);
  });

  it('历史最长与当前连续独立统计', () => {
    const result = computeStreak(
      ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-12-08'],
      today,
    );
    expect(result.current).toBe(1);
    expect(result.longest).toBe(4);
  });

  it('今天与昨天都没打卡 → 当前为 0', () => {
    const result = computeStreak(['2026-12-01'], today);
    expect(result.current).toBe(0);
    expect(result.longest).toBe(1);
  });

  it('空集合 → 0/0', () => {
    expect(computeStreak([], today)).toEqual({ current: 0, longest: 0 });
  });

  it('乱序输入也能正确统计最长连续', () => {
    expect(computeStreak(['2026-12-03', '2026-12-01', '2026-12-02'], today).longest).toBe(3);
  });
});
