import { Module } from '@nestjs/common';
import { SpacesModule } from '../spaces/spaces.module.js';
import { SeriesController, SpaceSeriesController } from './series.controller.js';
import { SeriesService } from './series.service.js';

@Module({
  imports: [SpacesModule],
  controllers: [SpaceSeriesController, SeriesController],
  providers: [SeriesService],
})
export class SeriesModule {}
