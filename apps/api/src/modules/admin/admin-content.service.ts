import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ErrorCode,
  type AdminPostDetailDto,
  type AdminPostListItemDto,
  type AdminPostListQuery,
  type AdminSpaceItemDto,
  type Paginated,
  type Visibility,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

const ADMIN_POST_SELECT = {
  id: true,
  title: true,
  slug: true,
  status: true,
  visibility: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  space: {
    select: {
      slug: true,
      name: true,
      owner: { select: { username: true } },
    },
  },
} as const;

const ADMIN_POST_DETAIL_SELECT = {
  ...ADMIN_POST_SELECT,
  contentMd: true,
  summary: true,
} as const;

type AdminPostRecord = Prisma.PostGetPayload<{ select: typeof ADMIN_POST_SELECT }>;

/**
 * 后台全量内容管理：浏览（含私密 / 草稿）、下架 / 恢复、删除。
 * 刻意不叠加任何可见性过滤——能进到这里的前提是已过 AdminAuthGuard；
 * 但也不提供正文编辑，内容所有权归站点用户。
 */
@Injectable()
export class AdminContentService {
  constructor(private readonly prisma: PrismaService) {}

  async listPosts(query: AdminPostListQuery): Promise<Paginated<AdminPostListItemDto>> {
    const where: Prisma.PostWhereInput = {
      ...(query.username ? { space: { owner: { username: query.username } } } : {}),
      ...(query.spaceSlug ? { space: { slug: query.spaceSlug } } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.visibility ? { visibility: query.visibility } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' as const } },
              { summary: { contains: query.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.post.count({ where }),
      this.prisma.post.findMany({
        where,
        select: ADMIN_POST_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items: rows.map(toAdminPostListItemDto),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  async getPost(id: string): Promise<AdminPostDetailDto> {
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: ADMIN_POST_DETAIL_SELECT,
    });
    if (!post) {
      throw this.postNotFound();
    }
    return { ...toAdminPostListItemDto(post), contentMd: post.contentMd, summary: post.summary };
  }

  /** 下架 / 恢复：只动 visibility，不改 status——文章归属与内容都不变 */
  async setPostVisibility(id: string, visibility: Visibility): Promise<AdminPostDetailDto> {
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: ADMIN_POST_DETAIL_SELECT,
    });
    if (!post) {
      throw this.postNotFound();
    }
    if (post.visibility !== visibility) {
      await this.prisma.post.update({ where: { id }, data: { visibility } });
    }
    return this.getPost(id);
  }

  /** 删除文章：postTags / shareLinks 随外键级联清理 */
  async deletePost(id: string): Promise<void> {
    const post = await this.prisma.post.findUnique({ where: { id }, select: { id: true } });
    if (!post) {
      throw this.postNotFound();
    }
    await this.prisma.post.delete({ where: { id } });
  }

  async listSpaces(): Promise<AdminSpaceItemDto[]> {
    const spaces = await this.prisma.space.findMany({
      select: {
        id: true,
        slug: true,
        name: true,
        visibility: true,
        createdAt: true,
        owner: { select: { username: true } },
        _count: { select: { posts: true } },
      },
      orderBy: [{ owner: { username: 'asc' } }, { sortOrder: 'asc' }],
    });
    return spaces.map((space) => ({
      id: space.id,
      slug: space.slug,
      name: space.name,
      visibility: space.visibility === 'public' ? 'public' : 'private',
      ownerUsername: space.owner.username,
      postCount: space._count.posts,
      createdAt: space.createdAt.toISOString(),
    }));
  }

  /** 删除空间：连同其下文章一并删除（tags / series / shareLinks 级联） */
  async deleteSpace(id: string): Promise<void> {
    const space = await this.prisma.space.findUnique({ where: { id }, select: { id: true } });
    if (!space) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '空间不存在',
      });
    }
    // posts.spaceId 是 Restrict，先显式清空文章再删空间；同一事务避免中途失败留下孤儿数据
    await this.prisma.$transaction(async (tx) => {
      await tx.post.deleteMany({ where: { spaceId: id } });
      await tx.space.delete({ where: { id } });
    });
  }

  private postNotFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '文章不存在',
    });
  }
}

function toAdminPostListItemDto(post: AdminPostRecord): AdminPostListItemDto {
  return {
    id: post.id,
    title: post.title,
    slug: post.slug,
    status: post.status,
    visibility: post.visibility,
    spaceSlug: post.space.slug,
    spaceName: post.space.name,
    ownerUsername: post.space.owner.username,
    publishedAt: post.publishedAt?.toISOString() ?? null,
    createdAt: post.createdAt.toISOString(),
    updatedAt: post.updatedAt.toISOString(),
  };
}
