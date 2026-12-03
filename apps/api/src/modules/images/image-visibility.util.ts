import type { Viewer } from '@maple/shared';
import type { Visibility } from '../../generated/prisma/client.js';

/** 判定图片可读性所需的最小形状（空间可见性为 null 表示未归类 / 空间已删除） */
export interface ImageReadShape {
  spaceId: string | null;
  spaceVisibility: Visibility | null;
  /** 图片自身显式可见性：public 的图片匿名可读 */
  visibility: Visibility;
  /** 图片 owner（上传用户） */
  ownerId: string;
  /** 是否为站点头像（头像图可能未归类到任何空间，必须单独放行） */
  isSiteAvatar: boolean;
}

/** 分享通道校验图片归属所需的最小文章形状 */
export interface ShareImagePostShape {
  contentMd: string;
  coverImageId: string | null;
}

const PUBLIC_IMMUTABLE = 'public, max-age=31536000, immutable';
const PRIVATE_NO_STORE = 'private, no-store';

/**
 * 图片可见性唯一判定（纯函数，便于穷举单测）。
 *
 * 多路放行（任一命中即可读取）：
 * 1. 图片 owner 本人（自己的图片全部可读）；
 * 2. image.visibility === 'public'（上传时显式指定）；
 * 3. 图片是站点头像（avatarImageId 引用，即使 spaceId 为空）；
 * 4. 图片属于公开空间（编辑器往公开空间上传的图片、公开文章封面）。
 *
 * 其余一律不可读。可读时调用方必须返回 404，不能 403，避免暴露图片存在性。
 * 私密空间图片由分享通道单独放行（见 isImageReferencedByPost）。
 */
export function canReadImage(image: ImageReadShape, viewer: Viewer): boolean {
  if (viewer.user && image.ownerId === viewer.user.id) {
    return true;
  }
  if (image.visibility === 'public') {
    return true;
  }
  if (image.isSiteAvatar) {
    return true;
  }
  return image.spaceId !== null && image.spaceVisibility === 'public';
}

/**
 * 缓存头：
 * - 公开图片 / 公开空间图片：内容固定，可长期 immutable 缓存；
 * - 头像：可能被站长随时替换 / 取消，只给 5 分钟公共缓存；
 * - 其余：private, no-store（分享通道固定 no-store）。
 */
export function cacheControlFor(image: ImageReadShape): string {
  if (image.visibility === 'public') {
    return PUBLIC_IMMUTABLE;
  }
  if (image.spaceId !== null && image.spaceVisibility === 'public') {
    return PUBLIC_IMMUTABLE;
  }
  if (image.isSiteAvatar) {
    return 'public, max-age=300';
  }
  return PRIVATE_NO_STORE;
}

/**
 * 分享通道的图片归属判定：只放行「被这篇文章引用」的图片。
 *
 * - 文章封面（coverImageId）直接放行；
 * - 正文里的 `/api/images/{id}`（或已重写后的 `/api/share/{token}/images/{id}`）放行；
 * - 同空间但未被本文引用的图片不放行，避免一个分享链接带走整个空间的图片。
 */
export function isImageReferencedByPost(post: ShareImagePostShape, imageId: string): boolean {
  if (post.coverImageId === imageId) {
    return true;
  }
  const id = escapeRegExp(imageId);
  const pattern = new RegExp(`/api/(?:share/[A-Za-z0-9_-]+/)?images/${id}(?![A-Za-z0-9_-])`);
  return pattern.test(post.contentMd);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
