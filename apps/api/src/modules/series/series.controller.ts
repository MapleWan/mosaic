import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateSeriesInputSchema,
  UpdateSeriesInputSchema,
  type CreateSeriesInput,
  type SeriesDetailDto,
  type SeriesDto,
  type UpdateSeriesInput,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { SeriesService } from './series.service.js';

/** 空间下的系列入口 */
@Controller('spaces')
export class SpaceSeriesController {
  constructor(private readonly series: SeriesService) {}

  @Get(':spaceSlug/series')
  list(
    @Param('spaceSlug') spaceSlug: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SeriesDto[]> {
    return this.series.listBySpace(spaceSlug, viewer);
  }

  /** 系列详情：文章按 seriesOrder 升序，其次 publishedAt 升序 */
  @Get(':spaceSlug/series/:seriesSlug')
  detail(
    @Param('spaceSlug') spaceSlug: string,
    @Param('seriesSlug') seriesSlug: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SeriesDetailDto> {
    return this.series.getDetail(spaceSlug, seriesSlug, viewer);
  }
}

/** 系列写操作：仅空间 owner；slug 冲突返回 409 */
@Controller('series')
export class SeriesController {
  constructor(private readonly series: SeriesService) {}

  @Post()
  @UseGuards(SessionGuard)
  create(
    @Body(new ZodValidationPipe(CreateSeriesInputSchema)) input: CreateSeriesInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SeriesDto> {
    return this.series.create(input, viewer);
  }

  @Patch(':id')
  @UseGuards(SessionGuard)
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateSeriesInputSchema)) input: UpdateSeriesInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SeriesDto> {
    return this.series.update(id, input, viewer);
  }

  /** 系列内文章的 seriesId 由外键 SetNull 自动置空；非 owner 一律 404 */
  @Delete(':id')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  remove(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.series.remove(id, viewer);
  }
}
