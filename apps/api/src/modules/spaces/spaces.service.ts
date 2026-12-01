import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ErrorCode,
  type CreateSpaceInput,
  type SpaceDto,
  type UpdateSpaceInput,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PostAccessService } from '../../common/visibility/post-access.service.js';
import { SpaceAccessService } from '../../common/visibility/space-access.service.js';
import { normalizeSlug, randomSlug, slugifyName } from '../../common/slug/slug.util.js';
import { SPACE_SUMMARY_SELECT, toSpaceDto, type SpaceSummaryRecord } from './space.mapper.js';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * 空间读写。
 *
 * 可见性口径：
 * - 列表 / 详情一律经 SpaceAccessService.whereFor / assertReadable，私有空间对匿名 404
 * - postCount 统一为「当前 viewer 可见的已发布文章数」，匿名不会把草稿/私密计入
 */
@Injectable()
export class SpacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly spaceAccess: SpaceAccessService,
    private readonly postAccess: PostAccessService,
  ) {}

  async list(viewer: Viewer): Promise<SpaceDto[]> {
    const spaces = await this.prisma.space.findMany({
      where: this.spaceAccess.whereFor(viewer),
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: SPACE_SUMMARY_SELECT,
    });
    if (spaces.length === 0) {
      return [];
    }

    const counts = await this.prisma.post.groupBy({
      by: ['spaceId'],
      where: {
        spaceId: { in: spaces.map((space) => space.id) },
        ...this.postAccess.whereFor(viewer),
        status: 'published',
      },
      _count: { _all: true },
    });
    const countBySpaceId = new Map(counts.map((row) => [row.spaceId, row._count._all]));

    return spaces.map((space) =>
      toSpaceDto(space, { postCount: countBySpaceId.get(space.id) ?? 0 }),
    );
  }

  async getBySlug(slug: string, viewer: Viewer): Promise<SpaceDto> {
    const space = await this.requireReadable(slug, viewer);
    const [postCount, tagCount, seriesCount] = await Promise.all([
      this.prisma.post.count({ where: this.visiblePublishedWhere(space.id, viewer) }),
      this.prisma.tag.count({ where: { spaceId: space.id } }),
      this.prisma.series.count({ where: { spaceId: space.id } }),
    ]);

    return toSpaceDto(space, { postCount, tagCount, seriesCount });
  }

  /** 供 posts / tags / series 复用的空间入口校验：私有空间对匿名一律 404 */
  async requireReadable(slug: string, viewer: Viewer): Promise<SpaceSummaryRecord> {
    const space = await this.prisma.space.findUnique({
      where: { slug },
      select: SPACE_SUMMARY_SELECT,
    });
    this.spaceAccess.assertReadable(space, viewer);
    return space;
  }

  async create(input: CreateSpaceInput): Promise<SpaceDto> {
    const slug =
      (input.slug ? normalizeSlug(input.slug) : slugifyName(input.name)) ?? randomSlug('space');
    await this.assertSlugAvailable(slug);

    const maxOrder = await this.prisma.space.aggregate({ _max: { sortOrder: true } });
    const space = await this.prisma.space.create({
      data: {
        slug,
        name: input.name,
        description: input.description ?? '',
        visibility: input.visibility,
        // 新空间默认排到最后，站长可用 PUT /spaces/order 调整
        sortOrder: (maxOrder._max.sortOrder ?? -1) + 1,
      },
      select: SPACE_SUMMARY_SELECT,
    });

    return toSpaceDto(space, { postCount: 0, tagCount: 0, seriesCount: 0 });
  }

  async update(id: string, input: UpdateSpaceInput, viewer: Viewer): Promise<SpaceDto> {
    const existing = await this.prisma.space.findUnique({
      where: { id },
      select: { id: true, slug: true },
    });
    if (!existing) {
      throw this.notFound();
    }

    const data: Prisma.SpaceUpdateInput = {};
    if (input.name !== undefined) {
      data.name = input.name;
    }
    if (input.description !== undefined) {
      data.description = input.description;
    }
    if (input.visibility !== undefined) {
      data.visibility = input.visibility;
    }
    if (input.sortOrder !== undefined) {
      data.sortOrder = input.sortOrder;
    }
    if (input.slug !== undefined) {
      const slug = normalizeSlug(input.slug);
      if (!slug) {
        throw new BadRequestException({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: 'slug 规范化后为空，请使用字母、数字或中文',
        });
      }
      if (slug !== existing.slug) {
        await this.assertSlugAvailable(slug);
        data.slug = slug;
      }
    }

    const space = await this.prisma.space.update({
      where: { id },
      data,
      select: SPACE_SUMMARY_SELECT,
    });

    return toSpaceDto(space, {
      postCount: await this.prisma.post.count({
        where: this.visiblePublishedWhere(space.id, viewer),
      }),
      tagCount: await this.prisma.tag.count({ where: { spaceId: space.id } }),
      seriesCount: await this.prisma.series.count({ where: { spaceId: space.id } }),
    });
  }

  async remove(id: string): Promise<void> {
    // count 与 delete 放同一事务：并发新增文章时不会出现「检查为 0 但删除撞外键」的竞态；
    // 即便外键仍被触发，异常过滤器会把 P2003 映射成 409 而不是 500。
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.space.findUnique({ where: { id }, select: { id: true } });
      if (!existing) {
        return { missing: true as const };
      }

      // posts.space_id 是 onDelete: Restrict，这里提前给出可读提示而不是冒 500
      const postCount = await tx.post.count({ where: { spaceId: id } });
      if (postCount > 0) {
        return { missing: false as const, postCount };
      }

      await tx.space.delete({ where: { id } });
      return { missing: false as const, postCount: 0 };
    });

    if (result.missing) {
      throw this.notFound();
    }
    if (result.postCount > 0) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: `空间下仍有 ${result.postCount} 篇文章，请先迁移或删除文章后再删除空间`,
      });
    }
  }

  /** 按 ids 顺序把 sort_order 重写为 0..n-1（事务内一次性提交） */
  async reorder(ids: string[]): Promise<{ ok: true }> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length !== ids.length) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '排序 id 不能重复',
      });
    }

    const found = await this.prisma.space.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true },
    });
    if (found.length !== uniqueIds.length) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '存在不存在的空间 id',
      });
    }

    await this.prisma.$transaction(
      uniqueIds.map((id, index) =>
        this.prisma.space.update({ where: { id }, data: { sortOrder: index } }),
      ),
    );

    return { ok: true };
  }

  /** 空间内「当前 viewer 可见的已发布文章」的 where 片段 */
  private visiblePublishedWhere(spaceId: string, viewer: Viewer): Prisma.PostWhereInput {
    return {
      spaceId,
      ...this.postAccess.whereFor(viewer),
      status: 'published',
    };
  }

  private async assertSlugAvailable(slug: string): Promise<void> {
    const existing = await this.prisma.space.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: `空间 slug 已被占用：${slug}`,
      });
    }
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '空间不存在',
    });
  }
}
