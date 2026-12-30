import { ImagesModule } from '../images/images.module.js';
import { ImportModule } from '../import/import.module.js';
import { SpaceArchiveService } from './space-archive.service.js';
import { LlmModule } from '../llm/llm.module.js';
import { SpaceIconService } from './space-icon.service.js';
import { Module } from '@nestjs/common';
import { SpacesController } from './spaces.controller.js';
import { SpacesService } from './spaces.service.js';

@Module({
  imports: [LlmModule, ImagesModule, ImportModule],
  controllers: [SpacesController],
  providers: [SpacesService, SpaceIconService, SpaceArchiveService],
  // posts / tags / series 复用空间入口校验（私有空间匿名 404）
  exports: [SpacesService],
})
export class SpacesModule {}
