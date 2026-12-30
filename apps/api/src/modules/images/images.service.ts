import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ImageDto, ImageListQuery, ImageSource, Paginated, Viewer } from '@maple/shared';
import { ErrorCode } from '@maple/shared';
import sharp, { type Metadata } from 'sharp';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { UploadedFileLike } from '../../common/http/uploaded-file.js';
import type { Prisma, Visibility } from '../../generated/prisma/client.js';
import { S3Service } from './s3.service.js';
import {
  cacheControlFor,
  canReadImage,
  isImageReferencedByPost,
  type ShareImagePostShape,
} from './image-visibility.util.js';
import { IMAGE_SELECT, toImageDto, type ImageRecord } from './image.mapper.js';

/** 单次上传上限，与 FilesInterceptor 的 maxCount 保持一致 */
export const MAX_UPLOAD_FILES = 20;
/** 单文件上限 10MB */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** 缩略图目标宽度（不放大） */
export const THUMB_WIDTH = 800;
/**
 * sharp 解码上限：1 亿像素。防解压炸弹（小文件声明超大画布）把进程内存打爆；
 * failOn: 'error' 让截断/损坏的输入直接抛错，而不是尽力解码出半张图。
 */
export const SHARP_READ_OPTIONS = { failOn: 'error', limitInputPixels: 100_000_000 } as const;

/** sharp 实际解码出的格式 → 对外 MIME / 扩展名；白名单之外一律拒收 */
const FORMAT_RULES: Record<string, { mime: string; ext: string }> = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  webp: { mime: 'image/webp', ext: 'webp' },
  gif: { mime: 'image/gif', ext: 'gif' },
  avif: { mime: 'image/avif', ext: 'avif' },
};

/** 读取路径额外需要的关联：空间可见性 + owner + 是否被站点或用户设为头像 */
const IMAGE_READ_SELECT = {
  ...IMAGE_SELECT,
  ownerId: true,
  space: { select: { visibility: true } },
  siteAvatars: { select: { id: true }, take: 1 },
  userAvatars: { select: { id: true }, take: 1 },
} as const;

type ImageReadRecord = Prisma.ImageGetPayload<{ select: typeof IMAGE_READ_SELECT }>;

export interface ImageStream {
  body: Readable;
  contentType: string;
  contentLength: number;
  etag: string;
  cacheControl: string;
}

/**
 * 图片库。
 *
 * - 上传：sharp 读取真实元数据（不信任客户端 Content-Type），统一生成 800px 宽 webp 缩略图，
 *   objectKey 全部由服务端生成，杜绝路径穿越；原图与缩略图都放私有 bucket。
 *   图片归属上传用户（ownerId），归类空间必须是自己的。
 * - 读取：经 API 代理，按多路规则判定（owner 本人 / 公开图 / 头像 / 公开空间）；不可读一律 404；
 *   公开图长缓存，其余 no-store；私密文章的图片只能经分享通道读取。
 */
@Injectable()
export class ImagesService {
  private readonly logger = new Logger(ImagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
  ) {}

  async upload(
    files: UploadedFileLike[],
    spaceId: string | undefined,
    visibility: Visibility,
    viewer: Viewer,
    /** 来源：默认写作素材；智能体对话附图传 `agent`，不列进图片库 */
    source: ImageSource = 'library',
  ): Promise<ImageDto[]> {
    if (files.length === 0) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '请至少上传 1 个文件（字段名 files）',
      });
    }
    if (files.length > MAX_UPLOAD_FILES) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: `单次最多上传 ${MAX_UPLOAD_FILES} 个文件`,
      });
    }

    const targetSpaceId = await this.resolveSpaceId(spaceId, viewer);
    const uploadedKeys: string[] = [];
    const createdIds: string[] = [];

    try {
      for (const file of files) {
        const data = await this.stageImage(file, targetSpaceId, viewer, uploadedKeys);
        const record = await this.prisma.image.create({
          data: { ...data, visibility, source },
          select: IMAGE_SELECT,
        });
        createdIds.push(record.id);
      }
    } catch (error) {
      // 尽力回滚：对象删除失败只记日志，不掩盖原始错误
      await this.rollbackImages(uploadedKeys);
      if (createdIds.length > 0) {
        await this.prisma.image.deleteMany({ where: { id: { in: createdIds } } });
      }
      throw error;
    }

    const rows = await this.prisma.image.findMany({
      where: { id: { in: createdIds } },
      select: IMAGE_SELECT,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));

    return createdIds
      .map((id) => byId.get(id))
      .filter((row): row is ImageRecord => row !== undefined)
      .map(toImageDto);
  }

  /**
   * 图片库列表：只返回当前用户自己的图，按来源分两档。
   *
   * - library（默认）：写作素材；
   * - agent：智能体对话附图，默认不进素材库（否则聊几次图库就被截图淹没），
   *   但用户要能回看，所以 `?source=agent` 单独可查。
   */
  async list(query: ImageListQuery, viewer: Viewer): Promise<Paginated<ImageDto>> {
    const where: Prisma.ImageWhereInput = {
      ownerId: viewer.user!.id,
      source: query.source ?? 'library',
      ...(query.spaceId ? { spaceId: query.spaceId } : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.image.count({ where }),
      this.prisma.image.findMany({
        where,
        select: IMAGE_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items: rows.map(toImageDto),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  async remove(id: string, viewer: Viewer): Promise<void> {
    const image = await this.prisma.image.findUnique({
      where: { id },
      select: { id: true, ownerId: true, objectKey: true, thumbKey: true },
    });
    // 非 owner 与不存在的图片同样 404
    if (!image || image.ownerId !== viewer.user!.id) {
      throw this.notFound();
    }

    await this.s3.deleteObject(image.objectKey);
    if (image.thumbKey) {
      await this.s3.deleteObject(image.thumbKey);
    }
    // 封面 / 头像引用由外键 SetNull 自动清理
    await this.prisma.image.delete({ where: { id } });
  }

  /** 流式读取：多路可见性判定，不可读一律 404，绝不 403 */
  async read(
    id: string,
    variant: 'raw' | 'thumb',
    viewer: Viewer,
  ): Promise<ImageStream> {
    const image = await this.findForRead(id);
    if (!image) {
      throw this.notFound();
    }

    const shape = {
      spaceId: image.spaceId,
      spaceVisibility: image.space?.visibility ?? null,
      visibility: image.visibility,
      ownerId: image.ownerId,
      isSiteAvatar: image.siteAvatars.length > 0 || image.userAvatars.length > 0,
    };
    if (!canReadImage(shape, viewer)) {
      throw this.notFound();
    }

    return this.stream(image, variant, cacheControlFor(shape));
  }

  /**
   * 分享通道读图：调用方已校验分享链接有效且已解锁；
   * 这里再限制「图片必须被这篇文章引用」，避免一个分享链接带走整个空间的图片。
   * 缓存固定 private, no-store：解锁凭据不被中间缓存放大。
   */
  async readShared(
    id: string,
    variant: 'raw' | 'thumb',
    post: ShareImagePostShape,
  ): Promise<ImageStream> {
    const image = await this.findForRead(id);
    if (!image || !isImageReferencedByPost(post, id)) {
      throw this.notFound();
    }

    return this.stream(image, variant, 'private, no-store');
  }

  /**
   * 后台代理读图：管理员可预览任意图片（含他人私密），不做归属/可见性判定；
   * 调用方必须已过 AdminAuthGuard。缓存固定 private, no-store。
   */
  async readAsAdmin(id: string, variant: 'raw' | 'thumb'): Promise<ImageStream> {
    const image = await this.findForRead(id);
    if (!image) {
      throw this.notFound();
    }
    return this.stream(image, variant, 'private, no-store');
  }

  private findForRead(id: string): Promise<ImageReadRecord | null> {
    return this.prisma.image.findUnique({
      where: { id },
      select: IMAGE_READ_SELECT,
    });
  }

  private async stream(
    image: ImageReadRecord,
    variant: 'raw' | 'thumb',
    cacheControl: string,
  ): Promise<ImageStream> {
    const useThumb = variant === 'thumb' && image.thumbKey !== null;
    const key = useThumb ? image.thumbKey : image.objectKey;
    if (!key) {
      throw this.notFound();
    }
    const contentType = useThumb ? 'image/webp' : image.mime;

    let output;
    try {
      output = await this.s3.getObject(key);
    } catch (error) {
      this.logger.error(
        `读取对象失败：image=${image.id} key=${key}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw this.notFound();
    }

    const body = output.Body as Readable | undefined;
    if (!body) {
      throw this.notFound();
    }

    return {
      body,
      contentType,
      contentLength: output.ContentLength ?? image.sizeBytes,
      etag: output.ETag ?? `"${image.id}-${useThumb ? 'thumb' : 'raw'}"`,
      cacheControl,
    };
  }

  /** 校验目标空间存在且属于当前用户；spaceId 省略表示未归类 */
  private async resolveSpaceId(
    spaceId: string | undefined,
    viewer: Viewer,
  ): Promise<string | null> {
    const trimmed = spaceId?.trim();
    if (!trimmed) {
      return null;
    }

    const space = await this.prisma.space.findUnique({
      where: { id: trimmed },
      select: { id: true, visibility: true, ownerId: true },
    });
    // 他人空间与不存在的空间同样报 400（上传参数错误，不单独泄露存在性）
    if (!space || space.ownerId !== viewer.user!.id) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '空间不存在',
      });
    }

    return space.id;
  }

  /** 普通上传和新空间导入共用同一套格式验证、缩略图和对象回滚。 */
  async stageImage(
    file: Pick<UploadedFileLike, 'originalname' | 'buffer'>,
    spaceId: string | null,
    viewer: Viewer,
    uploadedKeys: string[],
  ): Promise<Prisma.ImageUncheckedCreateInput> {
    const { original, thumb, ...data } = await this.prepare(file, spaceId);
    await this.s3.putObject(data.objectKey, original, data.mime);
    uploadedKeys.push(data.objectKey);
    await this.s3.putObject(data.thumbKey, thumb, 'image/webp');
    uploadedKeys.push(data.thumbKey);
    return { ...data, spaceId, ownerId: viewer.user!.id, visibility: 'private' };
  }

  async rollbackImages(uploadedKeys: string[]): Promise<void> {
    for (const key of uploadedKeys) {
      await this.s3.deleteObject(key).catch((cleanupError: unknown) => {
        this.logger.warn(
          `回滚对象失败：${key} ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
        );
      });
    }
  }

  private async prepare(
    file: Pick<UploadedFileLike, 'originalname' | 'buffer'>,
    spaceId: string | null,
  ): Promise<{
    objectKey: string;
    thumbKey: string;
    original: Buffer;
    thumb: Buffer;
    mime: string;
    width: number;
    height: number;
    sizeBytes: number;
    originalName: string;
  }> {
    const original = file.buffer;
    if (!Buffer.isBuffer(original) || original.byteLength === 0) {
      throw this.invalidFile(file.originalname, '文件内容为空');
    }
    if (original.byteLength > MAX_FILE_BYTES) {
      throw this.invalidFile(file.originalname, '单文件不得超过 10MB');
    }

    // 不信任客户端 mimetype / 扩展名：以 sharp 解码结果为准
    let metadata: Metadata;
    try {
      metadata = await sharp(original, SHARP_READ_OPTIONS).metadata();
    } catch {
      throw this.invalidFile(file.originalname, '无法识别的图片内容');
    }

    const format = metadata.format;
    const rule = format ? FORMAT_RULES[format] : undefined;
    if (!rule) {
      throw this.invalidFile(
        file.originalname,
        `不支持的图片格式：${format ?? 'unknown'}（允许 jpeg/png/webp/gif/avif）`,
      );
    }
    if (!metadata.width || !metadata.height) {
      throw this.invalidFile(file.originalname, '无法读取图片尺寸');
    }

    const now = new Date();
    const folder = `spaces/${spaceId ?? 'unassigned'}/${now.getUTCFullYear()}/${String(
      now.getUTCMonth() + 1,
    ).padStart(2, '0')}`;
    const uuid = randomUUID();
    const objectKey = `${folder}/${uuid}.${rule.ext}`;
    const thumbKey = `${folder}/${uuid}-thumb.webp`;

    // 统一转 webp；withoutEnlargement 保证小图不被放大
    const thumb = await sharp(original, SHARP_READ_OPTIONS)
      .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();

    return {
      objectKey,
      thumbKey,
      original,
      thumb,
      mime: rule.mime,
      width: metadata.width,
      height: metadata.height,
      sizeBytes: original.byteLength,
      originalName: sanitizeFileName(file.originalname),
    };
  }

  private invalidFile(fileName: string, reason: string): BadRequestException {
    return new BadRequestException({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: `${fileName}：${reason}`,
    });
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '图片不存在',
    });
  }
}

/** 原始文件名只用于展示，截断并去掉控制字符，避免污染日志与界面 */
function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (cleaned || 'image').slice(0, 200);
}
