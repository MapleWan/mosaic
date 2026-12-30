import { VectorIconSchema } from './vector-icon.js';
import { z } from 'zod';
import { DateTimeStringSchema, SlugSchema, VisibilitySchema } from './common.js';

/** 空间：文章的顶层容器，含独立文章 / 标签 / 系列 */
export const SpaceDtoSchema = z.object({
  icon: VectorIconSchema.nullable().optional(),
  id: z.string(),
  slug: SlugSchema,
  name: z.string(),
  description: z.string(),
  visibility: VisibilitySchema,
  sortOrder: z.number().int(),
  createdAt: DateTimeStringSchema,
  /** 当前访问者可见的已发布文章数（匿名不含草稿与私密） */
  postCount: z.number().int().nonnegative().optional(),
  /** 空间标签数（空间详情附带，列表接口不返回） */
  tagCount: z.number().int().nonnegative().optional(),
  /** 空间系列数（空间详情附带，列表接口不返回） */
  seriesCount: z.number().int().nonnegative().optional(),
  /** 当前访问者是否为空间 owner（前端据此显示编辑 / 写作入口） */
  canManage: z.boolean(),
});
export type SpaceDto = z.infer<typeof SpaceDtoSchema>;

/** 创建空间；slug 省略时由服务端从名称生成 */
export const CreateSpaceInputSchema = z.object({
  icon: VectorIconSchema.nullable().optional(),
  name: z.string().min(1).max(80),
  slug: SlugSchema.optional(),
  description: z.string().max(500).optional(),
  visibility: VisibilitySchema.default('public'),
});
export type CreateSpaceInput = z.infer<typeof CreateSpaceInputSchema>;

export const UpdateSpaceInputSchema = z.object({
  icon: VectorIconSchema.nullable().optional(),
  name: z.string().min(1).max(80).optional(),
  slug: SlugSchema.optional(),
  description: z.string().max(500).optional(),
  visibility: VisibilitySchema.optional(),
  sortOrder: z.number().int().min(0).optional(),
});
export type UpdateSpaceInput = z.infer<typeof UpdateSpaceInputSchema>;

/** 空间排序：按 ids 顺序重排 sort_order */
export const SpaceOrderInputSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
});
export type SpaceOrderInput = z.infer<typeof SpaceOrderInputSchema>;
