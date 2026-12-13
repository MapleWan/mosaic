import { z } from 'zod';
import { DateTimeStringSchema, PaginationQuerySchema, VisibilitySchema } from './common.js';

/**
 * 图片来源。
 *
 * library：写作素材（编辑器上传、图片库列表只看这一档）；
 * agent：智能体对话里随提问发上来的图，只供会话回放，不进素材库列表。
 */
export const ImageSourceSchema = z.enum(['library', 'agent']);
export type ImageSource = z.infer<typeof ImageSourceSchema>;

/** 图片元信息；url / thumbUrl 为经 API 代理的相对路径（/api/images/{id}） */
export const ImageDtoSchema = z.object({
  id: z.string(),
  spaceId: z.string().nullable().optional(),
  /** 显式可见性：public 的图片匿名可读；旧客户端忽略该字段也不受影响 */
  visibility: VisibilitySchema.optional(),
  /** 来源：缺省视为写作素材，兼容旧记录 */
  source: ImageSourceSchema.default('library'),
  mime: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sizeBytes: z.number().int().positive(),
  originalName: z.string(),
  url: z.string().min(1),
  thumbUrl: z.string().min(1),
  createdAt: DateTimeStringSchema,
});
export type ImageDto = z.infer<typeof ImageDtoSchema>;

/** 图片库查询：可按空间筛选，也可切换来源（素材库 / 对话附图） */
export const ImageListQuerySchema = PaginationQuerySchema.extend({
  spaceId: z.string().min(1).optional(),
  /** 省略按 library 处理（兼容旧客户端）；agent = 智能体对话附图，只做回看 */
  source: ImageSourceSchema.optional(),
});
export type ImageListQuery = z.infer<typeof ImageListQuerySchema>;

/** 批量上传表单里的可见性字段（可省略，默认 private） */
export const ImageUploadVisibilitySchema = VisibilitySchema.optional();
export type ImageUploadVisibility = z.infer<typeof ImageUploadVisibilitySchema>;
