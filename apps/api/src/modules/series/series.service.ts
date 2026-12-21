import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ErrorCode,
  MAX_SERIES_AGENT_POSTS,
  type CreateSeriesInput,
  type SeriesDetailDto,
  type SeriesDto,
  type SeriesReadDto,
  type UpdateSeriesInput,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PostAccessService } from '../../common/visibility/post-access.service.js';
import { SpaceAccessService } from '../../common/visibility/space-access.service.js';
import { normalizeSlug, randomSlug, slugifyName } from '../../common/slug/slug.util.js';
import { POST_LIST_SELECT, toPostListItemDto } from '../posts/post.mapper.js';
import { SpacesService } from '../spaces/spaces.service.js';
import { SERIES_SUMMARY_SELECT, toSeriesDto } from './series.mapper.js';

/**
 * 系列（专栏）读写。
 *
 * 详情里的文章列表经 whereFor(viewer) 过滤，按 seriesOrder 升序、
 * publishedAt 升序排列；无权访问者不会在系列页里看到草稿或私密文章。
 * 写操作（create / update / remove）要求 viewer 是所属空间的 owner。
 */
@Injectable()
export class SeriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly spaces: SpacesService,
    private readonly postAccess: PostAccessService,
    private readonly spaceAccess: SpaceAccessService,
  ) {}

  async listBySpace(spaceSlug: string, viewer: Viewer): Promise<SeriesDto[]> {
    const space = await this.spaces.requireReadable(spaceSlug, viewer);

    const seriesList = await this.prisma.series.findMany({
      where: { spaceId: space.id },
      orderBy: { name: 'asc' },
      select: SERIES_SUMMARY_SELECT,
    });
    if (seriesList.length === 0) {
      return [];
    }

    const counts = await this.prisma.post.groupBy({
      by: ['seriesId'],
      where: {
        seriesId: { in: seriesList.map((series) => series.id) },
        ...this.postAccess.whereFor(viewer),
        status: 'published',
      },
      _count: { _all: true },
    });
    const countBySeriesId = new Map(
      counts
        .filter((row): row is typeof row & { seriesId: string } => row.seriesId !== null)
        .map((row) => [row.seriesId, row._count._all]),
    );

    return seriesList.map((series) =>
      toSeriesDto(series, countBySeriesId.get(series.id) ?? 0),
    );
  }

  async getDetail(
    spaceSlug: string,
    seriesSlug: string,
    viewer: Viewer,
  ): Promise<SeriesDetailDto> {
    const space = await this.spaces.requireReadable(spaceSlug, viewer);
    const series = await this.prisma.series.findUnique({
      where: { spaceId_slug: { spaceId: space.id, slug: seriesSlug } },
      select: SERIES_SUMMARY_SELECT,
    });
    if (!series) {
      throw this.notFound();
    }

    const posts = await this.prisma.post.findMany({
      where: {
        spaceId: space.id,
        seriesId: series.id,
        ...this.postAccess.whereFor(viewer),
      },
      select: POST_LIST_SELECT,
      orderBy: [
        { seriesOrder: { sort: 'asc', nulls: 'last' } },
        { publishedAt: { sort: 'asc', nulls: 'last' } },
      ],
    });

    return {
      series: toSeriesDto(series, posts.length),
      posts: posts.map((post) => toPostListItemDto(post, viewer)),
    };
  }

  async create(input: CreateSeriesInput, viewer: Viewer): Promise<SeriesDto> {
    const space = await this.prisma.space.findUnique({
      where: { id: input.spaceId },
      select: { id: true, visibility: true, ownerId: true },
    });
    // 非 owner 与不存在的空间同样 404
    this.spaceAccess.assertWritable(space, viewer);

    const slug =
      (input.slug ? normalizeSlug(input.slug) : slugifyName(input.name)) ?? randomSlug('series');
    await this.assertSlugAvailable(space.id, slug);

    const series = await this.prisma.series.create({
      data: {
        spaceId: space.id,
        slug,
        name: input.name,
        description: input.description ?? '',
      },
      select: SERIES_SUMMARY_SELECT,
    });

    return toSeriesDto(series, 0);
  }

  async update(id: string, input: UpdateSeriesInput, viewer: Viewer): Promise<SeriesDto> {
    const existing = await this.prisma.series.findUnique({
      where: { id },
      select: {
        id: true,
        spaceId: true,
        slug: true,
        space: { select: { visibility: true, ownerId: true } },
      },
    });
    if (!existing) {
      throw this.notFound();
    }
    this.spaceAccess.assertWritable(existing.space, viewer);

    const data: { name?: string; description?: string; slug?: string } = {};
    if (input.name !== undefined) {
      data.name = input.name;
    }
    if (input.description !== undefined) {
      data.description = input.description;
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
        await this.assertSlugAvailable(existing.spaceId, slug);
        data.slug = slug;
      }
    }

    const series = await this.prisma.series.update({
      where: { id },
      data,
      select: SERIES_SUMMARY_SELECT,
    });

    const postCount = await this.prisma.post.count({
      where: { seriesId: id, ...this.postAccess.whereFor(viewer), status: 'published' },
    });

    return toSeriesDto(series, postCount);
  }

  /** 系列内文章的 seriesId 由外键 onDelete: SetNull 自动置空；非 owner 一律 404 */
  async remove(id: string, viewer: Viewer): Promise<void> {
    const existing = await this.prisma.series.findUnique({
      where: { id },
      select: { id: true, space: { select: { visibility: true, ownerId: true } } },
    });
    if (!existing) {
      throw this.notFound();
    }
    this.spaceAccess.assertWritable(existing.space, viewer);

    await this.prisma.series.delete({ where: { id } });
  }

  /**
   * 智能体读某个系列（series.read 的服务层）。
   *
   * 与 getDetail 的分工：那边面向页面展示（经 whereFor 可见性过滤 + 完整列表项）；
   * 这里只服务智能体，归属按 `space.ownerId` 硬收窄（同 posts.readContent 口径），
   * 自己的草稿也在列；别人的系列与不存在同样 404，不泄露存在性。
   */
  async readForAgent(
    viewer: Viewer,
    ref: { spaceSlug: string; slug: string },
  ): Promise<SeriesReadDto> {
    const userId = viewer.user?.id;
    if (!viewer.authenticated || !userId) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '需要登录后才能读取系列内容',
      });
    }

    const space = await this.prisma.space.findFirst({
      where: { slug: ref.spaceSlug, ownerId: userId },
      select: { id: true },
    });
    if (!space) {
      throw this.notFound();
    }
    const series = await this.prisma.series.findUnique({
      where: { spaceId_slug: { spaceId: space.id, slug: ref.slug } },
      select: SERIES_SUMMARY_SELECT,
    });
    if (!series) {
      throw this.notFound();
    }

    // 只取自己空间里的系列，无需可见性过滤：草稿也在列，模型拿 id 后能直接 posts.read
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.post.count({ where: { seriesId: series.id } }),
      this.prisma.post.findMany({
        where: { seriesId: series.id },
        select: {
          id: true,
          title: true,
          slug: true,
          status: true,
          seriesOrder: true,
          publishedAt: true,
        },
        orderBy: [
          { seriesOrder: { sort: 'asc', nulls: 'last' } },
          { publishedAt: { sort: 'asc', nulls: 'last' } },
        ],
        take: MAX_SERIES_AGENT_POSTS,
      }),
    ]);

    return {
      spaceSlug: ref.spaceSlug,
      slug: series.slug,
      name: series.name,
      description: series.description,
      total,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        status: row.status,
        order: row.seriesOrder,
        publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
      })),
    };
  }

  private async assertSlugAvailable(spaceId: string, slug: string): Promise<void> {
    const existing = await this.prisma.series.findUnique({
      where: { spaceId_slug: { spaceId, slug } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: `系列 slug 已被占用：${slug}`,
      });
    }
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '系列不存在',
    });
  }
}
