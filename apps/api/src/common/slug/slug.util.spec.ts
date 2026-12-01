import { describe, expect, it } from 'vitest';
import {
  clampSlug,
  findAvailableSlug,
  normalizeSlug,
  randomSlug,
  SLUG_MAX_LENGTH,
  slugifyName,
  slugifyTitle,
  withSlugSuffix,
} from './slug.util.js';

describe('normalizeSlug', () => {
  it('小写化并合并分隔符', () => {
    expect(normalizeSlug('Hello   World')).toBe('hello-world');
  });

  it('去掉首尾连字符与标点', () => {
    expect(normalizeSlug('--Hello，World!!--')).toBe('hello-world');
  });

  it('去拉丁变音符', () => {
    expect(normalizeSlug('Café Déjà vu')).toBe('cafe-deja-vu');
  });

  it('压不出有效字符时返回 null', () => {
    expect(normalizeSlug('！！！')).toBeNull();
    expect(normalizeSlug('')).toBeNull();
  });

  it('超长输入截断到上限且不留尾随连字符', () => {
    const slug = normalizeSlug(`${'a'.repeat(SLUG_MAX_LENGTH)} tail`);
    expect(slug).not.toBeNull();
    expect(slug!.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(slug!.endsWith('-')).toBe(false);
  });
});

describe('slugifyName / slugifyTitle', () => {
  it('中文转写为无声调拼音', () => {
    expect(slugifyName('你好，世界')).toBe('ni-hao-shi-jie');
  });

  it('中英混排保留连续拉丁片段', () => {
    expect(slugifyName('React 19 深入指南')).toBe('react-19-shen-ru-zhi-nan');
  });

  it('标题转写失败时回退 post-<8位十六进制>', () => {
    const slug = slugifyTitle('！！！');
    expect(slug).toMatch(/^post-[0-9a-f]{8}$/);
  });

  it('randomSlug 前缀与长度稳定', () => {
    expect(randomSlug('series')).toMatch(/^series-[0-9a-f]{8}$/);
  });
});

describe('clampSlug / withSlugSuffix', () => {
  it('未超长时保持原值', () => {
    expect(clampSlug('hello')).toBe('hello');
  });

  it('截断后去掉尾随连字符', () => {
    expect(clampSlug('abc-', 4)).toBe('abc');
  });

  it('第一次不加后缀，之后依次 -2 / -3', () => {
    expect(withSlugSuffix('hello', 1)).toBe('hello');
    expect(withSlugSuffix('hello', 2)).toBe('hello-2');
    expect(withSlugSuffix('hello', 3)).toBe('hello-3');
  });

  it('加后缀后总长度不超过上限', () => {
    const base = 'a'.repeat(SLUG_MAX_LENGTH);
    const candidate = withSlugSuffix(base, 12);
    expect(candidate.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(candidate.endsWith('-12')).toBe(true);
    expect(candidate.includes('--')).toBe(false);
  });
});

describe('findAvailableSlug 去重后缀', () => {
  it('首选未被占用时直接返回 base', async () => {
    await expect(findAvailableSlug('hello', async () => false)).resolves.toBe('hello');
  });

  it('按顺序跳过已占用的候选', async () => {
    const taken = new Set(['hello', 'hello-2', 'hello-3']);
    await expect(
      findAvailableSlug('hello', async (candidate) => taken.has(candidate)),
    ).resolves.toBe('hello-4');
  });

  it('极端冲突下退回随机 slug，由数据库唯一约束兜底', async () => {
    const slug = await findAvailableSlug('hello', async () => true);
    expect(slug).toMatch(/^post-[0-9a-f]{8}$/);
  });
});
