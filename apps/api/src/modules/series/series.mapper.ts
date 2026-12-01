import type { SeriesDto } from '@maple/shared';
import type { Prisma } from '../../generated/prisma/client.js';

export const SERIES_SUMMARY_SELECT = {
  id: true,
  name: true,
  slug: true,
  description: true,
} as const;

export type SeriesSummaryRecord = Prisma.SeriesGetPayload<{
  select: typeof SERIES_SUMMARY_SELECT;
}>;

/** postCount 由调用方按「当前 viewer 可见的已发布文章」口径算好传入 */
export function toSeriesDto(series: SeriesSummaryRecord, postCount: number): SeriesDto {
  return {
    id: series.id,
    name: series.name,
    slug: series.slug,
    description: series.description,
    postCount,
  };
}
