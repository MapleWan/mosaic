import { describe, expect, it } from 'vitest';
import { isShareablePostState } from './share-access.util.js';

describe('isShareablePostState：所有「已发布」文章可经分享通道读取', () => {
  it('published + private → true', () => {
    expect(isShareablePostState({ status: 'published', visibility: 'private' })).toBe(true);
  });

  it('撤稿（draft + private）→ false（链接按 404 处理）', () => {
    expect(isShareablePostState({ status: 'draft', visibility: 'private' })).toBe(false);
  });

  it('公开文章（published + public）→ true（支持私密空间内的公开文章分享）', () => {
    expect(isShareablePostState({ status: 'published', visibility: 'public' })).toBe(true);
  });

  it('draft + public → false', () => {
    expect(isShareablePostState({ status: 'draft', visibility: 'public' })).toBe(false);
  });
});
