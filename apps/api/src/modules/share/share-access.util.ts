import type { PostStatus, Visibility } from '../../generated/prisma/client.js';

/**
 * 分享通道只服务「已发布 + 私密」文章。
 *
 * 撤稿（draft）或转公开（public）后链接立即按 404 处理：
 * 与「已撤销 / 不存在」同一语义，不暴露文章当前状态。
 */
export function isShareablePostState(post: {
  status: PostStatus;
  visibility: Visibility;
}): boolean {
  return post.status === 'published' && post.visibility === 'private';
}
