import { Body, Controller, Delete, Get, HttpCode, Put, ParseIntPipe, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  GrowthDataSchema, GrowthEditSchema, TrendQuerySchema, type GrowthData, type GrowthEdit, type TrendQuery,
  AdoptReviewActionSchema, ReviewQuerySchema, ReviewWeekSchema,
  type AdoptReviewAction, type ReviewQuery, type ReviewWeek, type Viewer,
} from '@maple/shared';
import { CurrentViewer } from '../../../common/auth/current-viewer.decorator.js';
import { SessionGuard } from '../../../common/auth/session.guard.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { AGENT_CHAT_THROTTLE } from '../../../common/throttle/throttle-policy.js';
import { AgentsEnabledGuard } from '../agents-enabled.guard.js';
import { GrowthService } from './growth.service.js';
import { ReviewsService } from './reviews.service.js';

@Controller('journal/reviews')
@UseGuards(SessionGuard)
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService, private readonly growth: GrowthService) {}

  @Get('trends')
  trends(@CurrentViewer() viewer: Viewer,
    @Query(new ZodValidationPipe(TrendQuerySchema)) query: TrendQuery) {
    return this.reviews.trends(viewer, query);
  }

  @Post('trends')
  @HttpCode(200)
  @Throttle(AGENT_CHAT_THROTTLE)
  @UseGuards(AgentsEnabledGuard)
  analyze(@CurrentViewer() viewer: Viewer,
    @Body(new ZodValidationPipe(TrendQuerySchema)) query: TrendQuery) {
    return this.reviews.analyzeTrends(viewer, query);
  }

  @Get('growth')
  records(@CurrentViewer() viewer: Viewer) {
    return this.growth.list(viewer);
  }

  @Post('growth')
  @HttpCode(204)
  create(@CurrentViewer() viewer: Viewer,
    @Body(new ZodValidationPipe(GrowthDataSchema)) data: GrowthData) {
    return this.growth.create(viewer, data);
  }

  @Put('growth/:id')
  @HttpCode(204)
  edit(@CurrentViewer() viewer: Viewer, @Param('id') id: string,
    @Body(new ZodValidationPipe(GrowthEditSchema)) input: GrowthEdit) {
    return this.growth.edit(viewer, id, input);
  }

  @Delete('growth/:id')
  @HttpCode(204)
  deleteRecord(@CurrentViewer() viewer: Viewer, @Param('id') id: string,
    @Query('version', ParseIntPipe) version: number) {
    return this.growth.remove(viewer, id, version);
  }

  @Get()
  read(
    @Query(new ZodValidationPipe(ReviewQuerySchema)) query: ReviewQuery,
    @CurrentViewer() viewer: Viewer,
  ) {
    return this.reviews.read(viewer, query.day);
  }

  @Post('generate')
  @HttpCode(200)
  @Throttle(AGENT_CHAT_THROTTLE)
  @UseGuards(AgentsEnabledGuard)
  generate(
    @Body(new ZodValidationPipe(ReviewWeekSchema)) input: ReviewWeek,
    @CurrentViewer() viewer: Viewer,
  ) {
    return this.reviews.generate(viewer, input.weekStart);
  }

  @Post('actions')
  @HttpCode(200)
  adopt(
    @Body(new ZodValidationPipe(AdoptReviewActionSchema)) input: AdoptReviewAction,
    @CurrentViewer() viewer: Viewer,
  ) {
    return this.reviews.adopt(viewer, input);
  }

  @Delete(':weekStart')
  remove(@Param('weekStart') weekStart: string, @CurrentViewer() viewer: Viewer) {
    return this.reviews.remove(viewer, weekStart);
  }
}
