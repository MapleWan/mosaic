import { FileInterceptor } from '@nestjs/platform-express';
import type { UploadedFileLike } from '../../common/http/uploaded-file.js';
import { SpaceArchiveService } from './space-archive.service.js';
import { MAX_ARCHIVE_BYTES } from './space-archive.js';
import { Throttle } from '@nestjs/throttler';
import { SpaceIconService } from './space-icon.service.js';
import {
  BadRequestException,
  Body,
  UploadedFile,
  UseInterceptors,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  StreamableFile,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CreateSpaceInputSchema,
  GenerateIconInputSchema,
  type GenerateIconInput,
  type VectorIcon,
  SpaceOrderInputSchema,
  UpdateSpaceInputSchema,
  type CreateSpaceInput,
  type SpaceDto,
  type SpaceOrderInput,
  type UpdateSpaceInput,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { SpacesService } from './spaces.service.js';

@Controller('spaces')
export class SpacesController {
  constructor(
    private readonly spaces: SpacesService,
    private readonly archives: SpaceArchiveService,
    private readonly icons: SpaceIconService,
  ) {}

  @Post('generate-icon')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  generateIcon(
    @Body(new ZodValidationPipe(GenerateIconInputSchema)) input: GenerateIconInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<VectorIcon> {
    return this.icons.generate(viewer.user!.id, input.prompt);
  }

  /** 匿名只返回 public 空间；登录用户额外返回自己的空间；mine=true 只看自己的 */
  @Get()
  list(
    @CurrentViewer() viewer: Viewer,
    @Query('mine') mine?: string,
  ): Promise<SpaceDto[]> {
    return this.spaces.list(viewer, mine === 'true');
  }

  @Get(':id/export')
  @UseGuards(SessionGuard)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  async exportPosts(
    @Param('id') id: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<StreamableFile> {
    const archive = await this.archives.exportPosts(id, viewer);
    return new StreamableFile(archive, {
      type: 'application/zip',
      disposition: 'attachment; filename="posts.zip"',
    });
  }

  /** 空间详情：私有空间对匿名一律 404，附带文章 / 标签 / 系列计数 */
  @Get(':slug')
  getBySlug(
    @Param('slug') slug: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SpaceDto> {
    return this.spaces.getBySlug(slug, viewer);
  }

  @Post('from-zip')
  @UseGuards(SessionGuard)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('archive', {
    limits: { files: 1, fields: 1, fieldSize: 65536, fileSize: MAX_ARCHIVE_BYTES },
  }))
  createFromZip(
    @Body('space') raw: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SpaceDto> {
    if (!file?.buffer) throw new BadRequestException('请选择空间 ZIP 文件');
    let input: CreateSpaceInput;
    try {
      // 不接收目标空间 ID；归档只能随新空间一起创建。
      input = CreateSpaceInputSchema.strict().parse(JSON.parse(raw));
    } catch {
      throw new BadRequestException('请检查新空间的名称、slug 和可见性');
    }
    return this.archives.createFromArchive(input, file.buffer, viewer);
  }

  @Post()
  @UseGuards(SessionGuard)
  create(
    @Body(new ZodValidationPipe(CreateSpaceInputSchema)) input: CreateSpaceInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SpaceDto> {
    return this.spaces.create(input, viewer);
  }

  /** 排序接口必须先于 :id 路由声明，避免被参数路由吞掉 */
  @Put('order')
  @UseGuards(SessionGuard)
  reorder(
    @Body(new ZodValidationPipe(SpaceOrderInputSchema)) input: SpaceOrderInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<{ ok: true }> {
    return this.spaces.reorder(input.ids, viewer);
  }

  @Patch(':id')
  @UseGuards(SessionGuard)
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateSpaceInputSchema)) input: UpdateSpaceInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SpaceDto> {
    return this.spaces.update(id, input, viewer);
  }

  /** 空间内仍有文章时返回 409，提示先迁移或删除文章；非 owner 一律 404 */
  @Delete(':id')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  remove(
    @Param('id') id: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<void> {
    return this.spaces.remove(id, viewer);
  }
}
