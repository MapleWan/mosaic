import { Injectable, NotFoundException } from '@nestjs/common';
import { ErrorCode, type Viewer } from '@maple/shared';
import type { PostStatus, Prisma, Visibility } from '../../generated/prisma/client.js';

/** assertReadable 需要的最小文章形状（含所在空间可见性） */
export interface ReadablePostShape {
  status: PostStatus;
  visibility: Visibility;
  space: { visibility: Visibility };
}

/**
 * 文章可见性唯一入口。
 *
 * ⚠️ 凡是查询文章都必须经过这里拼 where：文章列表、详情、标签页、系列页、
 * 搜索原始 SQL、sitemap、首页聚合。漏掉一处就会把草稿或私密内容暴露给匿名访客。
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

  /** 按访问者取过滤条件：匿名只看到公开内容，站长看全部 */
  whereFor(viewer: Viewer): Prisma.PostWhereInput {
    return viewer.canEdit ? {} : this.publicWhere();
  }

  /** 空间可见性是否允许该访问者阅读（匿名仅 public 空间） */
  canReadSpace(space: { visibility: Visibility }, viewer: Viewer): boolean {
    return viewer.canEdit || space.visibility === 'public';
  }

  /** 单篇文章是否可读 */
  canRead(post: ReadablePostShape, viewer: Viewer): boolean {
    if (viewer.canEdit) {
      return true;
    }
    return (
      post.status === 'published' &&
      post.visibility === 'public' &&
      post.space.visibility === 'public'
    );
  }

  /**
   * 不可读一律抛 404，绝不 403：避免向匿名访客泄露「这篇文章存在」。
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
}
