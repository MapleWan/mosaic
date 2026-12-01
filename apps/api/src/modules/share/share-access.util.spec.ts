import { describe, expect, it } from 'vitest';
import { isShareablePostState } from './share-access.util.js';

describe('isShareablePostState：只有「已发布 + 私密」可经分享通道读取', () => {
  it('published + private → true', () => {
    expect(isShareablePostState({ status: 'published', visibility: 'private' })).toBe(true);
  });

  it('撤稿（draft + private）→ false（链接按 404 处理）', () => {
    expect(isShareablePostState({ status: 'draft', visibility: 'private' })).toBe(false);
  });

  it('转公开（published + public）→ false（无需分享通道）', () => {
    expect(isShareablePostState({ status: 'published', visibility: 'public' })).toBe(false);
  });

  it('draft + public → false', () => {
    expect(isShareablePostState({ status: 'draft', visibility: 'public' })).toBe(false);
  });
});
