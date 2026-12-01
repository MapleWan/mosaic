import { Module } from '@nestjs/common';
import { SearchModule } from '../search/search.module.js';
import { SpacesModule } from '../spaces/spaces.module.js';
import { PostsController, SpacePostsController } from './posts.controller.js';
import { PostsService } from './posts.service.js';

@Module({
  imports: [SpacesModule, SearchModule],
  controllers: [SpacePostsController, PostsController],
  providers: [PostsService],
  // tags / series 复用同一套列表查询与 DTO 映射
  exports: [PostsService],
})
export class PostsModule {}
