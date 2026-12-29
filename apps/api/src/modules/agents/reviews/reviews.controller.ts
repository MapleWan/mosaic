import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdoptReviewActionSchema, ReviewQuerySchema, ReviewWeekSchema,
  type AdoptReviewAction, type ReviewQuery, type ReviewWeek, type Viewer,
} from '@maple/shared';
import { CurrentViewer } from '../../../common/auth/current-viewer.decorator.js';
import { SessionGuard } from '../../../common/auth/session.guard.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { AGENT_CHAT_THROTTLE } from '../../../common/throttle/throttle-policy.js';
import { AgentsEnabledGuard } from '../agents-enabled.guard.js';
import { ReviewsService } from './reviews.service.js';

@Controller('journal/reviews')
@UseGuards(SessionGuard)
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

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
