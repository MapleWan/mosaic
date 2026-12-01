import { Module } from '@nestjs/common';
import { SpacesController } from './spaces.controller.js';
import { SpacesService } from './spaces.service.js';

@Module({
  controllers: [SpacesController],
  providers: [SpacesService],
  // posts / tags / series 复用空间入口校验（私有空间匿名 404）
  exports: [SpacesService],
})
export class SpacesModule {}
