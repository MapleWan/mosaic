import { z } from 'zod';
import { DateTimeStringSchema } from './common.js';

/** 搜索查询：q 至少 1 个字符，spaceSlug 可限定单空间 */
export const SearchQuerySchema = z.object({
  q: z.string().min(1).max(200),
  spaceSlug: z.string().min(1).optional(),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

/** 单条搜索结果；highlight 为已转义、仅含 <mark> 的安全 HTML 片段 */
export const SearchResultItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  spaceSlug: z.string(),
  spaceName: z.string(),
  url: z.string().min(1),
  highlight: z.string(),
  publishedAt: DateTimeStringSchema.nullable().optional(),
});
export type SearchResultItem = z.infer<typeof SearchResultItemSchema>;

export const SearchResultSchema = z.object({
  items: z.array(SearchResultItemSchema),
  total: z.number().int().nonnegative(),
  tookMs: z.number().nonnegative(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;
