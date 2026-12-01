import { Global, Module } from '@nestjs/common';
import { PostAccessService } from './post-access.service.js';
import { SpaceAccessService } from './space-access.service.js';

/**
 * 可见性服务全局可用：后续 P3 / P4 的 spaces、posts、tags、series、search、sitemap
 * 都必须从这里取过滤条件，避免每个模块各写一套 where。
 */
@Global()
@Module({
  providers: [PostAccessService, SpaceAccessService],
  exports: [PostAccessService, SpaceAccessService],
})
export class VisibilityModule {}
