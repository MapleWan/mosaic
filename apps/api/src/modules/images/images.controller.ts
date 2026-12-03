import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { SkipThrottle } from '@nestjs/throttler';
import {
  ErrorCode,
  ImageListQuerySchema,
  ImageUploadVisibilitySchema,
  type ImageDto,
  type ImageListQuery,
  type Paginated,
  type Viewer,
  type Visibility,
} from '@maple/shared';
import { z } from 'zod';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { CookieResponse } from '../../common/http/request-context.js';
import type { UploadedFileLike } from '../../common/http/uploaded-file.js';
import { decodeUploadedFileNames } from '../../common/http/multipart-file-name.js';
import {
  ImagesService,
  MAX_FILE_BYTES,
  MAX_UPLOAD_FILES,
} from './images.service.js';

const ReadImageQuerySchema = z.object({
  variant: z.enum(['raw', 'thumb']).default('raw'),
});
type ReadImageQuery = z.infer<typeof ReadImageQuerySchema>;

@Controller('images')
export class ImagesController {
  constructor(private readonly images: ImagesService) {}

  /**
   * 图片库（仅登录用户，只看自己的图片）：?spaceId&page&pageSize，按 createdAt desc。
   * 图片是写作素材，未归类图片也可能被草稿引用，因此列表不对外开放。
   */
  @Get()
  @UseGuards(SessionGuard)
  list(
    @Query(new ZodValidationPipe(ImageListQuerySchema)) query: ImageListQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<ImageDto>> {
    return this.images.list(query, viewer);
  }

  /**
   * 批量上传（仅登录用户）：multipart，字段名 files，最多 20 个、单文件 10MB。
   * 空间通过表单字段 spaceId 传入（可省略 = 未归类）；
   * 可见性通过 visibility=public|private 指定（可省略，默认 private）。
   */
  @Post()
  @UseGuards(SessionGuard)
  @UseInterceptors(
    FilesInterceptor('files', MAX_UPLOAD_FILES, {
      limits: { files: MAX_UPLOAD_FILES, fileSize: MAX_FILE_BYTES },
    }),
  )
  upload(
    @UploadedFiles() files: UploadedFileLike[] | undefined,
    @Body() body: Record<string, unknown>,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ImageDto[]> {
    return this.images.upload(
      decodeUploadedFileNames(files ?? []),
      readSpaceId(body),
      readVisibility(body),
      viewer,
    );
  }

  /**
   * 图片代理（公开）：公开空间图片匿名可读，其余一律 404。
   * Express 会把 HEAD 映射到本处理器，返回相同的头但无 body。
   * 豁免全局限流：一篇文章可能引用十几张图（含 variant=thumb），
   * 拿不到可信 IP 时全局限额是全站共享的，计图片请求会把匿名访客整体打成 429。
   */
  @Get(':id')
  @SkipThrottle()
  async read(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(ReadImageQuerySchema)) query: ReadImageQuery,
    @CurrentViewer() viewer: Viewer,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<StreamableFile> {
    const file = await this.images.read(id, query.variant, viewer);

    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.contentLength));
    res.setHeader('ETag', file.etag);
    res.setHeader('Cache-Control', file.cacheControl);

    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.contentLength,
    });
  }

  /** 删除图片（仅 owner）：先删对象再删记录，对象不存在不报错 */
  @Delete(':id')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  remove(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.images.remove(id, viewer);
  }
}

/** multipart 文本字段可能是 string / string[]，统一取第一个非空值 */
function readSpaceId(body: Record<string, unknown> | undefined): string | undefined {
  const raw = body?.spaceId;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** 上传可见性：省略 = private；非法值直接 400，不静默降级 */
function readVisibility(body: Record<string, unknown> | undefined): Visibility {
  const raw = body?.visibility;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === null || value === '') {
    return 'private';
  }
  const parsed = ImageUploadVisibilitySchema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: 'visibility 只能是 public 或 private',
    });
  }
  return parsed.data ?? 'private';
}
