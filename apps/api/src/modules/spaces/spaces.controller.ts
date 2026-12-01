import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  CreateSpaceInputSchema,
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
  constructor(private readonly spaces: SpacesService) {}

  /** 匿名只返回 public 空间；站长返回全部（含私有） */
  @Get()
  list(@CurrentViewer() viewer: Viewer): Promise<SpaceDto[]> {
    return this.spaces.list(viewer);
  }

  /** 空间详情：私有空间对匿名一律 404，附带文章 / 标签 / 系列计数 */
  @Get(':slug')
  getBySlug(
    @Param('slug') slug: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SpaceDto> {
    return this.spaces.getBySlug(slug, viewer);
  }

  @Post()
  @UseGuards(SessionGuard)
  create(
    @Body(new ZodValidationPipe(CreateSpaceInputSchema)) input: CreateSpaceInput,
  ): Promise<SpaceDto> {
    return this.spaces.create(input);
  }

  /** 排序接口必须先于 :id 路由声明，避免被参数路由吞掉 */
  @Put('order')
  @UseGuards(SessionGuard)
  reorder(
    @Body(new ZodValidationPipe(SpaceOrderInputSchema)) input: SpaceOrderInput,
  ): Promise<{ ok: true }> {
    return this.spaces.reorder(input.ids);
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

  /** 空间内仍有文章时返回 409，提示先迁移或删除文章 */
  @Delete(':id')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  remove(@Param('id') id: string): Promise<void> {
    return this.spaces.remove(id);
  }
}
