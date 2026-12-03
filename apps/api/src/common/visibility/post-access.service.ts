import { Injectable, NotFoundException } from '@nestjs/common';
import { ErrorCode, type Viewer } from '@maple/shared';
import type { PostStatus, Prisma, Visibility } from '../../generated/prisma/client.js';

/** assertReadable 需要的最小文章形状（含所在空间可见性与归属） */
export interface ReadablePostShape {
  status: PostStatus;
  visibility: Visibility;
  space: { visibility: Visibility; ownerId: string };
}

/**
 * 文章可见性唯一入口。
 *
 * ⚠️ 凡是查询文章都必须经过这里拼 where：列表、详情、标签页、系列页、feed、
 * 搜索原始 SQL、sitemap、首页聚合。漏掉一处就会把草稿或私密内容暴露出去。
 * 口径：公开内容对所有人可见；用户额外看到自己空间里的全部文章（含草稿/私密）；
 * 管理员不从主站通道访问内容（另走 /admin）。
 */
@Injectable()
export class PostAccessService {
  /** 匿名可见：已发布 + 公开 + 所在空间公开 */
  publicWhere(): Prisma.PostWhereInput {
    return {
      status: 'published',
      visibility: 'public',
      space: { visibility: 'public' },
    };
  }

  /** 按访问者取过滤条件：未登录只看公开内容，登录用户额外看到自己空间的文章 */
  whereFor(viewer: Viewer): Prisma.PostWhereInput {
    if (!viewer.authenticated || !viewer.user) {
      return this.publicWhere();
    }
    return { OR: [this.publicWhere(), { space: { ownerId: viewer.user.id } }] };
  }

  /** 空间可见性是否允许该访问者阅读（公开空间人人可读，私密空间仅 owner） */
  canReadSpace(space: { visibility: Visibility; ownerId: string }, viewer: Viewer): boolean {
    return space.visibility === 'public' || space.ownerId === viewer.user?.id;
  }

  /** 单篇文章是否可读：自己空间的文章全部可读，否则需公开三条件 */
  canRead(post: ReadablePostShape, viewer: Viewer): boolean {
    if (viewer.user && post.space.ownerId === viewer.user.id) {
      return true;
    }
    return (
      post.status === 'published' &&
      post.visibility === 'public' &&
      post.space.visibility === 'public'
    );
  }

  /**
   * 不可读一律抛 404，绝不 403：避免向访客泄露「这篇文章存在」。
   * 传入 null 也返回 404，便于「先查再判」的调用方统一处理。
   */
  assertReadable<T extends ReadablePostShape>(
    post: T | null | undefined,
    viewer: Viewer,
  ): asserts post is T {
    if (!post || !this.canRead(post, viewer)) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '文章不存在',
      });
    }
  }

  /** 仅所在空间 owner 可写；无权文章与不存在文章同样 404 */
  assertWritable<T extends ReadablePostShape>(
    post: T | null | undefined,
    viewer: Viewer,
  ): asserts post is T {
    if (!post || !viewer.user || post.space.ownerId !== viewer.user.id) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '文章不存在',
      });
    }
  }
}
