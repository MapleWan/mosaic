import type {
  PostDetailDto,
  PostListItemDto,
  PostNeighborDto,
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
  space: { select: { slug: true, name: true, visibility: true } },
  series: { select: { slug: true, name: true } },
  coverImage: { select: { id: true, width: true, height: true } },
  postTags: { select: { tag: { select: { name: true } } } },
} as const;

/** 详情额外需要正文与上下篇计算依据（spaceId / seriesId / seriesOrder） */
export const POST_DETAIL_SELECT = {
  ...POST_LIST_SELECT,
  contentMd: true,
  spaceId: true,
  seriesId: true,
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

export function toPostListItemDto(post: PostListRecord): PostListItemDto {
  return {
    id: post.id,
    slug: post.slug,
    title: post.title,
    summary: post.summary,
    spaceSlug: post.space.slug,
    spaceName: post.space.name,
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
  prev: PostNeighborRecord | null,
  next: PostNeighborRecord | null,
): PostDetailDto {
  return {
    ...toPostListItemDto(post),
    contentMd: post.contentMd,
    prev: toPostNeighborDto(prev),
    next: toPostNeighborDto(next),
  };
}
