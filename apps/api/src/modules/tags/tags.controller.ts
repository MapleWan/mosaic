import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  PostListQuerySchema,
  type Paginated,
  type PostListItemDto,
  type PostListQuery,
  type TagListDto,
  type Viewer,
} from '@maple/shared';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PostsService } from '../posts/posts.service.js';
import { TagsService } from './tags.service.js';

@Controller('spaces')
export class TagsController {
  constructor(
    private readonly tags: TagsService,
    private readonly posts: PostsService,
  ) {}

  /** 空间标签列表；私有空间对匿名 404 */
  @Get(':spaceSlug/tags')
  list(
    @Param('spaceSlug') spaceSlug: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<TagListDto> {
    return this.tags.listBySpace(spaceSlug, viewer);
  }

  /** 按标签分页：直接复用文章列表查询管线（含可见性过滤） */
  @Get(':spaceSlug/tags/:tagSlug/posts')
  listPosts(
    @Param('spaceSlug') spaceSlug: string,
    @Param('tagSlug') tagSlug: string,
    @Query(new ZodValidationPipe(PostListQuerySchema)) query: PostListQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<PostListItemDto>> {
    // 路径参数优先于 query 里的 tagSlug，避免 URL 与过滤条件不一致
    return this.posts.list(spaceSlug, { ...query, tagSlug }, viewer);
  }
}
