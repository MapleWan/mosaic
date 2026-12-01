import { z } from 'zod';
import { SlugSchema } from './common.js';
import { PostListItemDtoSchema } from './posts.js';

/** 系列（专栏）归属空间，文章按 series_order 排序 */
export const SeriesDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: SlugSchema,
  description: z.string(),
  postCount: z.number().int().nonnegative(),
});
export type SeriesDto = z.infer<typeof SeriesDtoSchema>;

export const CreateSeriesInputSchema = z.object({
  spaceId: z.string().min(1),
  name: z.string().min(1).max(100),
  slug: SlugSchema.optional(),
  description: z.string().max(500).optional(),
});
export type CreateSeriesInput = z.infer<typeof CreateSeriesInputSchema>;

export const UpdateSeriesInputSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  slug: SlugSchema.optional(),
  description: z.string().max(500).optional(),
});
export type UpdateSeriesInput = z.infer<typeof UpdateSeriesInputSchema>;

/** 系列详情：系列信息 + 按 seriesOrder 升序的全部可见文章 */
export const SeriesDetailDtoSchema = z.object({
  series: SeriesDtoSchema,
  posts: z.array(PostListItemDtoSchema),
});
export type SeriesDetailDto = z.infer<typeof SeriesDetailDtoSchema>;
