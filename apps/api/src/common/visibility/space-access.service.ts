import { Injectable, NotFoundException } from '@nestjs/common';
import { ErrorCode, type Viewer } from '@maple/shared';
import type { Prisma, Visibility } from '../../generated/prisma/client.js';

export interface ReadableSpaceShape {
  visibility: Visibility;
}

/**
 * 空间可见性唯一入口。
 *
 * ⚠️ 凡是查询空间（列表、详情、空间内标签 / 系列 / 文章入口）都必须经过这里，
 * 匿名只能看到 public 空间，私密空间对匿名一律 404。
 */
@Injectable()
export class SpaceAccessService {
  publicWhere(): Prisma.SpaceWhereInput {
    return { visibility: 'public' };
  }

  whereFor(viewer: Viewer): Prisma.SpaceWhereInput {
    return viewer.canEdit ? {} : this.publicWhere();
  }

  canRead(space: ReadableSpaceShape, viewer: Viewer): boolean {
    return viewer.canEdit || space.visibility === 'public';
  }

  /** 私有空间与不存在的空间对匿名返回同一个 404 */
  assertReadable<T extends ReadableSpaceShape>(
    space: T | null | undefined,
    viewer: Viewer,
  ): asserts space is T {
    if (!space || !this.canRead(space, viewer)) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '空间不存在',
      });
    }
  }
}
