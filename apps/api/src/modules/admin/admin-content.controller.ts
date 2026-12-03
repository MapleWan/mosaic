import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  AdminPostListQuerySchema,
  VisibilityInputSchema,
  type AdminPostDetailDto,
  type AdminPostListItemDto,
  type AdminPostListQuery,
  type AdminSpaceItemDto,
  type AdminStatsDto,
  type Paginated,
  type Visibility,
  type VisibilityInput,
} from '@maple/shared';
import { z } from 'zod';
import { AdminAuthGuard } from '../../common/admin-auth/admin-auth.guard.js';
import type { CookieResponse } from '../../common/http/request-context.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { ImagesService } from '../images/images.service.js';
import { AdminContentService } from './admin-content.service.js';
import { AdminService } from './admin.service.js';

const ReadImageQuerySchema = z.object({
  variant: z.enum(['raw', 'thumb']).default('raw'),
});
type ReadImageQuery = z.infer<typeof ReadImageQuerySchema>;

/**
 * 后台内容管理 + 概览 + 图片代理。
 * 全量口径：不过滤可见性，私密 / 草稿一律可见（前提已过 AdminAuthGuard）。
 */
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminContentController {
  constructor(
    private readonly admin: AdminService,
    private readonly content: AdminContentService,
    private readonly images: ImagesService,
  ) {}

  @Get('stats')
  stats(): Promise<AdminStatsDto> {
    return this.admin.stats();
  }

  @Get('posts')
  listPosts(
    @Query(new ZodValidationPipe(AdminPostListQuerySchema)) query: AdminPostListQuery,
  ): Promise<Paginated<AdminPostListItemDto>> {
    return this.content.listPosts(query);
  }

  @Get('posts/:id')
  getPost(@Param('id') id: string): Promise<AdminPostDetailDto> {
    return this.content.getPost(id);
  }

  /** 下架 / 恢复：只切 visibility，不改 status、不动归属 */
  @Patch('posts/:id/visibility')
  setPostVisibility(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VisibilityInputSchema)) input: VisibilityInput,
  ): Promise<AdminPostDetailDto> {
    return this.content.setPostVisibility(id, input.visibility as Visibility);
  }

  @Delete('posts/:id')
  @HttpCode(204)
  deletePost(@Param('id') id: string): Promise<void> {
    return this.content.deletePost(id);
  }

  @Get('spaces')
  listSpaces(): Promise<AdminSpaceItemDto[]> {
    return this.content.listSpaces();
  }

  /** 连同空间下文章一并删除（用户侧内容不可恢复，后台刻意提供此能力） */
  @Delete('spaces/:id')
  @HttpCode(204)
  deleteSpace(@Param('id') id: string): Promise<void> {
    return this.content.deleteSpace(id);
  }

  /** 后台预览任意图片（含他人私密）；与主站图片代理同样的流式响应 */
  @Get('images/:id')
  async readImage(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(ReadImageQuerySchema)) query: ReadImageQuery,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<StreamableFile> {
    const file = await this.images.readAsAdmin(id, query.variant);

    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.contentLength));
    res.setHeader('ETag', file.etag);
    res.setHeader('Cache-Control', file.cacheControl);

    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.contentLength,
    });
  }
}
