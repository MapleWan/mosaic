import type { ImageDto } from '@maple/shared';
import type { Prisma } from '../../generated/prisma/client.js';

export const IMAGE_SELECT = {
  id: true,
  spaceId: true,
  objectKey: true,
  thumbKey: true,
  mime: true,
  width: true,
  height: true,
  sizeBytes: true,
  originalName: true,
  visibility: true,
  source: true,
  createdAt: true,
} as const;

export type ImageRecord = Prisma.ImageGetPayload<{ select: typeof IMAGE_SELECT }>;

/** 图片一经上传即固定，URL 用 id 派生，前端永远不接触对象存储地址 */
export function imageUrl(id: string, variant?: 'thumb'): string {
  return variant === 'thumb' ? `/api/images/${id}?variant=thumb` : `/api/images/${id}`;
}

export function toImageDto(image: ImageRecord): ImageDto {
  return {
    id: image.id,
    spaceId: image.spaceId,
    mime: image.mime,
    width: image.width,
    height: image.height,
    sizeBytes: image.sizeBytes,
    originalName: image.originalName,
    visibility: image.visibility,
    source: image.source,
    url: imageUrl(image.id),
    // 历史记录可能没有缩略图，此时退回原图，保证契约里 thumbUrl 永远可用
    thumbUrl: image.thumbKey ? imageUrl(image.id, 'thumb') : imageUrl(image.id),
    createdAt: image.createdAt.toISOString(),
  };
}
