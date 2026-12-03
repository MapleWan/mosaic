import { Injectable, NotFoundException } from '@nestjs/common';
import { ErrorCode, type Viewer } from '@maple/shared';
import type { Prisma, Visibility } from '../../generated/prisma/client.js';

export interface ReadableSpaceShape {
  visibility: Visibility;
  ownerId: string;
}

/**
 * 空间可见性唯一入口。
 *
 * ⚠️ 凡是查询空间（列表、详情、空间内标签 / 系列 / 文章入口）都必须经过这里，
 * 匿名只能看到 public 空间；登录用户额外看到自己拥有的空间；
 * 对不可读 / 不可写的空间一律 404。管理员不从主站通道访问内容（另走 /admin）。
 */
@Injectable()
export class SpaceAccessService {
  publicWhere(): Prisma.SpaceWhereInput {
    return { visibility: 'public' };
  }

  whereFor(viewer: Viewer): Prisma.SpaceWhereInput {
    if (!viewer.authenticated || !viewer.user) {
      return this.publicWhere();
    }
    return { OR: [this.publicWhere(), { ownerId: viewer.user.id }] };
  }

  canRead(space: ReadableSpaceShape, viewer: Viewer): boolean {
    if (space.visibility === 'public') {
      return true;
    }
    return viewer.user?.id === space.ownerId;
  }

  /** 私有空间与不存在的空间对无权访问者返回同一个 404 */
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

  /** 仅空间 owner 可写；他人空间与不存在的空间同样 404，不泄露存在性 */
  assertWritable<T extends ReadableSpaceShape>(
    space: T | null | undefined,
    viewer: Viewer,
  ): asserts space is T {
    if (!space || !viewer.user || space.ownerId !== viewer.user.id) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '空间不存在',
      });
    }
  }
}
