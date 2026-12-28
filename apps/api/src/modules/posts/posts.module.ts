import { Module } from '@nestjs/common';
import { ImagesModule } from '../images/images.module.js';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { LlmModule } from '../llm/llm.module.js';
import { SearchModule } from '../search/search.module.js';
import { SpacesModule } from '../spaces/spaces.module.js';
import { AiCoverService } from './ai-cover.service.js';
import { AiWritingService } from './ai-writing.service.js';
import { FeedController, PostsController, SpacePostsController } from './posts.controller.js';
import { PostsService } from './posts.service.js';

@Module({
  imports: [SpacesModule, SearchModule, LlmModule, KnowledgeModule, ImagesModule],
  controllers: [FeedController, SpacePostsController, PostsController],
  providers: [PostsService, AiWritingService, AiCoverService],
  // tags / series 复用同一套列表查询与 DTO 映射
  exports: [PostsService],
})
export class PostsModule {}
