import { Injectable } from '@nestjs/common';
import type { TagDto, TagListDto, Viewer } from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PostAccessService } from '../../common/visibility/post-access.service.js';
import { SpacesService } from '../spaces/spaces.service.js';

/**
 * 空间标签。
 *
 * postCount 口径与文章列表一致：当前 viewer 可见的已发布文章数，
 * 匿名不会把私密 / 草稿文章的标签计数算进去。
 */
@Injectable()
export class TagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly spaces: SpacesService,
    private readonly postAccess: PostAccessService,
  ) {}

  async listBySpace(spaceSlug: string, viewer: Viewer): Promise<TagListDto> {
    const space = await this.spaces.requireReadable(spaceSlug, viewer);

    const tags = await this.prisma.tag.findMany({
      where: { spaceId: space.id },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true },
    });
    if (tags.length === 0) {
      return { items: [] };
    }

    const counts = await this.prisma.postTag.groupBy({
      by: ['tagId'],
      where: {
        tag: { spaceId: space.id },
        post: {
          ...this.postAccess.whereFor(viewer),
          status: 'published',
        },
      },
      _count: { _all: true },
    });
    const countByTagId = new Map(counts.map((row) => [row.tagId, row._count._all]));

    const items: TagDto[] = tags
      .map((tag) => ({
        id: tag.id,
        name: tag.name,
        slug: tag.slug,
        postCount: countByTagId.get(tag.id) ?? 0,
      }))
      // postCount=0 的标签只被草稿 / 私密文章使用，暴露标签名等于泄露未公开内容的存在；
      // 只有空间 owner 本人保留全量（与图片库一致）
      .filter((tag) => tag.postCount > 0 || space.ownerId === viewer.user?.id);

    return { items };
  }
}
