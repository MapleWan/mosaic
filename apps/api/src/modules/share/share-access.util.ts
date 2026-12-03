import type { PostStatus, Visibility } from '../../generated/prisma/client.js';

/**
 * 分享通道服务所有「已发布」文章。
 *
 * 早期只允许「已发布 + 私密」，但多租户后出现了新的死角：
 * 私密空间里的公开文章对外不可达（空间闸），却又不能生成分享链接，
 * owner 没有任何方式把内容交给特定的人。现在公开文章同样可分享；
 * 是否需要密码由 owner 自行决定（私密文章建议务必设密码）。
 * 撤稿（draft）后链接立即按 404 处理：与「已撤销 / 不存在」同一语义，
 * 不暴露文章当前状态。
 */
export function isShareablePostState(post: {
  status: PostStatus;
  visibility: Visibility;
}): boolean {
  return post.status === 'published';
}
