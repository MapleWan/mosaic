import { z } from 'zod';
import { SlugSchema } from './common.js';

/** 标签归属空间 */
export const TagDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: SlugSchema,
  postCount: z.number().int().nonnegative(),
});
export type TagDto = z.infer<typeof TagDtoSchema>;

/** 空间标签列表 */
export const TagListDtoSchema = z.object({
  items: z.array(TagDtoSchema),
});
export type TagListDto = z.infer<typeof TagListDtoSchema>;
