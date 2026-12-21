import { Module } from '@nestjs/common';
import { SpacesModule } from '../spaces/spaces.module.js';
import { SeriesController, SpaceSeriesController } from './series.controller.js';
import { SeriesService } from './series.service.js';

@Module({
  imports: [SpacesModule],
  controllers: [SpaceSeriesController, SeriesController],
  providers: [SeriesService],
  // agents 模块的 series.read 工具要复用同一套归属收窄逻辑，不能再开一条数据访问路径
  exports: [SeriesService],
})
export class SeriesModule {}
