import { describe, expect, it } from 'vitest';
import { resolvePoolMax } from './checkpointer.js';

/**
 * 这里只测池上限的解析——构造真 Pool 会去连库，不属于单测。
 * 之所以单独锁这个函数：`Number('')` 是 0，而 docker-compose 在 `.env` 里
 * 写了键却没赋值时透传的正是空串，`max: 0` 的表现比「回落默认」难排得多。
 */
describe('resolvePoolMax', () => {
  it('没配或配了无效值都回落到默认 5', () => {
    expect(resolvePoolMax(undefined)).toBe(5);
    expect(resolvePoolMax('')).toBe(5);
    expect(resolvePoolMax('abc')).toBe(5);
    expect(resolvePoolMax('0')).toBe(5);
    expect(resolvePoolMax('-3')).toBe(5);
    expect(resolvePoolMax('2.5')).toBe(5);
    expect(resolvePoolMax('Infinity')).toBe(5);
  });

  it('合法区间内按配置取值', () => {
    expect(resolvePoolMax('1')).toBe(1);
    expect(resolvePoolMax('8')).toBe(8);
  });

  it('超过硬上限时回落，而不是把连接数敞给 pg', () => {
    expect(resolvePoolMax('21')).toBe(5);
    expect(resolvePoolMax('500')).toBe(5);
  });
});
