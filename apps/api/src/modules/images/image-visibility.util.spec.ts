import type { Viewer } from '@maple/shared';
import { describe, expect, it } from 'vitest';
import {
  cacheControlFor,
  canReadImage,
  isImageReferencedByPost,
  type ImageReadShape,
} from './image-visibility.util.js';

const ANONYMOUS: Viewer = { authenticated: false, canEdit: false };
const OWNER: Viewer = {
  authenticated: true,
  user: { id: 'user_1', username: 'maple' },
  canEdit: true,
};
const OTHER: Viewer = {
  authenticated: true,
  user: { id: 'user_2', username: 'guest' },
  canEdit: true,
};

function image(overrides: Partial<ImageReadShape> = {}): ImageReadShape {
  return {
    spaceId: 'space_private',
    spaceVisibility: 'private',
    visibility: 'private',
    ownerId: 'user_1',
    isSiteAvatar: false,
    ...overrides,
  };
}

describe('canReadImage：owner / 公开图 / 头像 / 公开空间 / 其余 404', () => {
  it('owner 可读自己全部图片（含私密空间、未归类）', () => {
    expect(canReadImage(image(), OWNER)).toBe(true);
    expect(canReadImage(image({ spaceId: null, spaceVisibility: null }), OWNER)).toBe(true);
  });

  it('他人（即使已登录）不可读 owner 的私密未归类图片', () => {
    expect(canReadImage(image(), OTHER)).toBe(false);
    expect(canReadImage(image({ spaceId: null, spaceVisibility: null }), OTHER)).toBe(false);
  });

  it('匿名可读显式 visibility=public 的图片（即使未归类 / 私密空间）', () => {
    expect(canReadImage(image({ visibility: 'public' }), ANONYMOUS)).toBe(true);
    expect(
      canReadImage(image({ visibility: 'public', spaceId: null, spaceVisibility: null }), ANONYMOUS),
    ).toBe(true);
  });

  it('匿名可读站点头像（即使 spaceId 为空）', () => {
    expect(
      canReadImage(image({ isSiteAvatar: true, spaceId: null, spaceVisibility: null }), ANONYMOUS),
    ).toBe(true);
  });

  it('匿名可读公开空间图片', () => {
    expect(canReadImage(image({ spaceVisibility: 'public' }), ANONYMOUS)).toBe(true);
  });

  it('匿名不可读私密空间的 private 图片（分享通道单独放行）', () => {
    expect(canReadImage(image(), ANONYMOUS)).toBe(false);
  });

  it('匿名不可读未归类且非公开非头像的图片（fail closed）', () => {
    expect(canReadImage(image({ spaceId: null, spaceVisibility: null }), ANONYMOUS)).toBe(false);
  });

  it('匿名不可读空间已丢失（spaceId 有值但关联为 null）的私密图片', () => {
    expect(canReadImage(image({ spaceVisibility: null }), ANONYMOUS)).toBe(false);
  });
});

describe('cacheControlFor：公开内容长缓存，头像短缓存，其余 no-store', () => {
  it('visibility=public → 长期 immutable', () => {
    expect(cacheControlFor(image({ visibility: 'public' }))).toBe(
      'public, max-age=31536000, immutable',
    );
  });

  it('公开空间图片 → 长期 immutable', () => {
    expect(cacheControlFor(image({ spaceVisibility: 'public' }))).toBe(
      'public, max-age=31536000, immutable',
    );
  });

  it('头像 → 5 分钟公共缓存（可被站长替换）', () => {
    expect(
      cacheControlFor(image({ isSiteAvatar: true, spaceId: null, spaceVisibility: null })),
    ).toBe('public, max-age=300');
  });

  it('私密 / 未归类 → private, no-store', () => {
    expect(cacheControlFor(image())).toBe('private, no-store');
    expect(cacheControlFor(image({ spaceId: null, spaceVisibility: null }))).toBe(
      'private, no-store',
    );
  });
});

describe('isImageReferencedByPost：分享通道只放行本文引用的图片', () => {
  const POST = {
    coverImageId: 'cover_1',
    contentMd: '正文 ![图](/api/images/img_1) 与分享地址 /api/share/tok123/images/img_2',
  };

  it('封面放行', () => {
    expect(isImageReferencedByPost(POST, 'cover_1')).toBe(true);
  });

  it('正文 /api/images/{id} 放行', () => {
    expect(isImageReferencedByPost(POST, 'img_1')).toBe(true);
  });

  it('已重写的 /api/share/{token}/images/{id} 同样放行（幂等重写不破坏）', () => {
    expect(isImageReferencedByPost(POST, 'img_2')).toBe(true);
  });

  it('未被本文引用的图片拒绝（不放大到整个空间）', () => {
    expect(isImageReferencedByPost(POST, 'img_other')).toBe(false);
    expect(
      isImageReferencedByPost({ coverImageId: null, contentMd: '无图片的正文' }, 'img_1'),
    ).toBe(false);
  });

  it('id 前缀相同但并非同一张图时拒绝（边界匹配）', () => {
    expect(isImageReferencedByPost({ coverImageId: null, contentMd: '/api/images/img_1' }, 'img_')).toBe(
      false,
    );
  });

  it('正文含正则特殊字符的 id 按字面量匹配', () => {
    expect(
      isImageReferencedByPost({ coverImageId: null, contentMd: '/api/images/a.b' }, 'a.b'),
    ).toBe(true);
    expect(
      isImageReferencedByPost({ coverImageId: null, contentMd: '/api/images/axb' }, 'a.b'),
    ).toBe(false);
  });
});
