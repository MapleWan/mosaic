import { VectorIconSchema } from '@maple/shared';
import type { SpaceDto, Viewer } from '@maple/shared';
import type { Prisma } from '../../generated/prisma/client.js';

/** 列表 / 详情 / 内部校验共用的空间字段 */
export const SPACE_SUMMARY_SELECT = {
  id: true,
  icon: true,
  slug: true,
  name: true,
  description: true,
  visibility: true,
  sortOrder: true,
  ownerId: true,
  createdAt: true,
} as const;

export type SpaceSummaryRecord = Prisma.SpaceGetPayload<{
  select: typeof SPACE_SUMMARY_SELECT;
}>;

export interface SpaceCounts {
  postCount?: number;
  tagCount?: number;
  seriesCount?: number;
}

/** Space 实体 → SpaceDto；统计数由调用方按「当前 viewer 可见」口径算好传入；canManage 按归属计算 */
export function toSpaceDto(
  space: SpaceSummaryRecord,
  viewer: Viewer,
  counts: SpaceCounts = {},
): SpaceDto {
  return {
    id: space.id,
    icon: VectorIconSchema.safeParse(space.icon).data ?? null,
    slug: space.slug,
    name: space.name,
    description: space.description,
    visibility: space.visibility === 'public' ? 'public' : 'private',
    sortOrder: space.sortOrder,
    createdAt: space.createdAt.toISOString(),
    canManage: space.ownerId === viewer.user?.id,
    ...(counts.postCount === undefined ? {} : { postCount: counts.postCount }),
    ...(counts.tagCount === undefined ? {} : { tagCount: counts.tagCount }),
    ...(counts.seriesCount === undefined ? {} : { seriesCount: counts.seriesCount }),
  };
}
