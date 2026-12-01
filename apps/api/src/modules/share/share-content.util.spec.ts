import { describe, expect, it } from 'vitest';
import { rewriteShareImageUrls } from './share-content.util.js';

const TOKEN = 'tok_AbC-123';

describe('rewriteShareImageUrls：正文图片地址改走分享通道', () => {
  it('把 /api/images/{id} 重写为 /api/share/{token}/images/{id}', () => {
    expect(rewriteShareImageUrls('![图](/api/images/img_1)', TOKEN)).toBe(
      `![图](/api/share/${TOKEN}/images/img_1)`,
    );
  });

  it('多处引用全部重写', () => {
    const content = 'a /api/images/one b /api/images/two c';
    expect(rewriteShareImageUrls(content, TOKEN)).toBe(
      `a /api/share/${TOKEN}/images/one b /api/share/${TOKEN}/images/two c`,
    );
  });

  it('保留 query string（如 ?variant=thumb）', () => {
    expect(rewriteShareImageUrls('/api/images/img_1?variant=thumb', TOKEN)).toBe(
      `/api/share/${TOKEN}/images/img_1?variant=thumb`,
    );
  });

  it('同源绝对 URL 只替换路径部分', () => {
    expect(rewriteShareImageUrls('https://example.com/api/images/img_1', TOKEN)).toBe(
      `https://example.com/api/share/${TOKEN}/images/img_1`,
    );
  });

  it('已重写过的地址不会被二次重写（幂等）', () => {
    const once = rewriteShareImageUrls('/api/images/img_1', TOKEN);
    expect(rewriteShareImageUrls(once, TOKEN)).toBe(once);
  });

  it('没有图片引用的正文原样返回', () => {
    const content = '# 标题\n\n普通正文，无图片。';
    expect(rewriteShareImageUrls(content, TOKEN)).toBe(content);
  });
});
