import { VectorIconSchema } from '@maple/shared';
import type {
  PostDetailDto,
  PostListItemDto,
  PostNeighborDto,
  Viewer,
} from '@maple/shared';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * 列表 / 详情共用的字段选择。
 * 集中在这里，保证 tags、series、coverImage 摘要与 shared 契约一一对应。
 */
export const POST_LIST_SELECT = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  visibility: true,
  status: true,
  seriesOrder: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  space: {
    select: {
      slug: true,
      name: true,
      icon: true,
      visibility: true,
      ownerId: true,
      owner: { select: { username: true, displayName: true } },
    },
  },
  series: { select: { slug: true, name: true } },
  coverImage: { select: { id: true, width: true, height: true } },
  postTags: { select: { tag: { select: { name: true } } } },
} as const;

/** 详情额外需要正文与上下篇计算依据（spaceId / seriesId / seriesOrder），阅读量只在详情回传 */
export const POST_DETAIL_SELECT = {
  ...POST_LIST_SELECT,
  contentMd: true,
  spaceId: true,
  seriesId: true,
  viewCount: true,
} as const;

/** 上下篇只暴露最小摘要 */
export const POST_NEIGHBOR_SELECT = {
  id: true,
  slug: true,
  title: true,
} as const;

export type PostListRecord = Prisma.PostGetPayload<{ select: typeof POST_LIST_SELECT }>;
export type PostDetailRecord = Prisma.PostGetPayload<{ select: typeof POST_DETAIL_SELECT }>;
export type PostNeighborRecord = Prisma.PostGetPayload<{ select: typeof POST_NEIGHBOR_SELECT }>;

/** 标签名去重 + 稳定排序，避免数据库返回顺序影响前端 diff */
function mapTagNames(postTags: { tag: { name: string } }[]): string[] {
  return [...new Set(postTags.map((item) => item.tag.name))].sort((left, right) =>
    left.localeCompare(right, 'zh-Hans-CN'),
  );
}

/**
 * 文章列表项 → DTO；canManage 按「viewer 是否空间 owner」计算；
 * 作者信息默认省略，首页聚合 feed 与详情页传 includeAuthor 才输出。
 */
export function toPostListItemDto(
  post: PostListRecord,
  viewer: Viewer,
  opts: { includeAuthor?: boolean } = {},
): PostListItemDto {
  return {
    id: post.id,
    slug: post.slug,
    title: post.title,
    summary: post.summary,
    spaceSlug: post.space.slug,
    spaceName: post.space.name,
    spaceIcon: VectorIconSchema.safeParse(post.space.icon).data ?? null,
    // 显式归一化，保证 DTO 永远只出现两个合法枚举值
    visibility: post.visibility === 'public' ? 'public' : 'private',
    status: post.status === 'published' ? 'published' : 'draft',
    tags: mapTagNames(post.postTags),
    series: post.series
      ? { slug: post.series.slug, name: post.series.name, order: post.seriesOrder }
      : null,
    coverImage: post.coverImage
      ? {
          id: post.coverImage.id,
          width: post.coverImage.width,
          height: post.coverImage.height,
        }
      : null,
    publishedAt: post.publishedAt?.toISOString() ?? null,
    createdAt: post.createdAt.toISOString(),
    updatedAt: post.updatedAt.toISOString(),
    canManage: post.space.ownerId === viewer.user?.id,
    ...(opts.includeAuthor
      ? { authorUsername: post.space.owner.username, authorDisplayName: post.space.owner.displayName }
      : {}),
  };
}

export function toPostNeighborDto(
  post: PostNeighborRecord | null | undefined,
): PostNeighborDto | null {
  if (!post) {
    return null;
  }

  return { id: post.id, slug: post.slug, title: post.title };
}

export function toPostDetailDto(
  post: PostDetailRecord,
  viewer: Viewer,
  prev: PostNeighborRecord | null,
  next: PostNeighborRecord | null,
): PostDetailDto {
  return {
    // 详情页头部要展示作者入口，恒定输出作者字段
    ...toPostListItemDto(post, viewer, { includeAuthor: true }),
    contentMd: post.contentMd,
    prev: toPostNeighborDto(prev),
    next: toPostNeighborDto(next),
    viewCount: post.viewCount,
  };
}
