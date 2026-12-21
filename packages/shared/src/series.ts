import { z } from 'zod';
import { DateTimeStringSchema, SlugSchema } from './common.js';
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

/** 智能体读系列时一次最多回多少篇（系列页提问的场景，给得下就一次给完） */
export const MAX_SERIES_AGENT_POSTS = 50;

/**
 * 系列列表里的文章条目（智能体 series.read）。
 *
 * 刻意不复用 PostListItemDto：那边带封面 / 阅读数 / 权限判定结果等展示字段，
 * 模型只需要「按序号知道系列里有什么、能不能读正文」。
 */
export const SeriesAgentPostDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  slug: SlugSchema,
  status: z.enum(['draft', 'published']),
  /** 系列内序号；null = 未设序号 */
  order: z.number().int().nullable(),
  publishedAt: DateTimeStringSchema.nullable(),
});
export type SeriesAgentPostDto = z.infer<typeof SeriesAgentPostDtoSchema>;

export const SeriesReadDtoSchema = z.object({
  spaceSlug: SlugSchema,
  slug: SlugSchema,
  name: z.string(),
  description: z.string(),
  /** 系列内自己的文章总数（可能大于 items.length） */
  total: z.number().int().nonnegative(),
  items: z.array(SeriesAgentPostDtoSchema),
});
export type SeriesReadDto = z.infer<typeof SeriesReadDtoSchema>;
