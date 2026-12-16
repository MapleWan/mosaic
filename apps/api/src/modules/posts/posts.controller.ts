import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  AssignSeriesInputSchema,
  AutosaveInputSchema,
  CreatePostInputSchema,
  FeedQuerySchema,
  POST_VIEW_VISITOR_COOKIE,
  PostListQuerySchema,
  UpdatePostInputSchema,
  VisibilityInputSchema,
  type AssignSeriesInput,
  type AssignSeriesResultDto,
  type AutosaveInput,
  type CreatePostInput,
  type FeedQuery,
  type Paginated,
  type PostDetailDto,
  type PostListItemDto,
  type PostListQuery,
  type PostViewResultDto,
  type UpdatePostInput,
  type Viewer,
  type VisibilityInput,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { parseCookies, type ViewerRequest } from '../../common/http/request-context.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PostsService } from './posts.service.js';

/** 首页聚合 feed：全体用户的公开已发布文章，作者列随响应输出 */
@Controller('feed')
export class FeedController {
  constructor(private readonly posts: PostsService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(FeedQuerySchema)) query: FeedQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<PostListItemDto>> {
    return this.posts.listFeed(query, viewer);
  }
}

/** 空间下的文章入口：列表 / 详情 / 新建 */
@Controller('spaces')
export class SpacePostsController {
  constructor(private readonly posts: PostsService) {}

  /** 匿名只出公开已发布；登录用户可带 status 过滤自己空间内的草稿 */
  @Get(':spaceSlug/posts')
  list(
    @Param('spaceSlug') spaceSlug: string,
    @Query(new ZodValidationPipe(PostListQuerySchema)) query: PostListQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<PostListItemDto>> {
    return this.posts.list(spaceSlug, query, viewer);
  }

  /** 私有空间 / 私密文章 / 草稿对匿名一律 404 */
  @Get(':spaceSlug/posts/:postSlug')
  detail(
    @Param('spaceSlug') spaceSlug: string,
    @Param('postSlug') postSlug: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<PostDetailDto> {
    return this.posts.getDetail(spaceSlug, postSlug, viewer);
  }

  /**
   * 记录一次阅读：由文章详情页客户端在挂载后显式上报。
   * 不放进详情 GET，避免 Link 预取 / 爬虫 / generateMetadata 把阅读量刷高。
   */
  @Post(':spaceSlug/posts/:postSlug/view')
  @HttpCode(200)
  trackView(
    @Param('spaceSlug') spaceSlug: string,
    @Param('postSlug') postSlug: string,
    @CurrentViewer() viewer: Viewer,
    @Req() req: ViewerRequest,
  ): Promise<PostViewResultDto> {
    const visitorId = parseCookies(req.headers.cookie)[POST_VIEW_VISITOR_COOKIE];
    const userAgent = req.headers['user-agent'];
    return this.posts.trackView(spaceSlug, postSlug, viewer, {
      visitorId,
      ip: req.ip,
      userAgent: typeof userAgent === 'string' ? userAgent : undefined,
    });
  }

  @Post(':spaceSlug/posts')
  @UseGuards(SessionGuard)
  create(
    @Param('spaceSlug') spaceSlug: string,
    @Body(new ZodValidationPipe(CreatePostInputSchema)) input: CreatePostInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<PostDetailDto> {
    return this.posts.create(spaceSlug, input, viewer);
  }
}

/** 文章自身的写操作：全部仅空间 owner */
@Controller('posts')
export class PostsController {
  constructor(private readonly posts: PostsService) {}

  @Patch(':id')
  @UseGuards(SessionGuard)
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdatePostInputSchema)) input: UpdatePostInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<PostDetailDto> {
    return this.posts.update(id, input, viewer);
  }

  /** 分享链接与标签关联随文章级联删除；非 owner 一律 404 */
  @Delete(':id')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  remove(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.posts.remove(id, viewer);
  }

  /**
   * 批量加入 / 移出系列（仅文章所属空间的 owner）。
   *
   * 路径固定为两段且第二段不是 `visibility`，与 `:id` / `:id/visibility` 不会相互误匹配。
   */
  @Patch('series/assign')
  @UseGuards(SessionGuard)
  assignSeries(
    @Body(new ZodValidationPipe(AssignSeriesInputSchema)) input: AssignSeriesInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AssignSeriesResultDto> {
    return this.posts.assignSeries(input, viewer);
  }

  /** 一键切换公开 / 私密；草稿返回 409 */
  @Patch(':id/visibility')
  @UseGuards(SessionGuard)
  setVisibility(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VisibilityInputSchema)) input: VisibilityInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<PostDetailDto> {
    return this.posts.setVisibility(id, input.visibility, viewer);
  }

  /** 编辑器自动保存：updatedAt 乐观并发，冲突 409 */
  @Post(':id/autosave')
  @UseGuards(SessionGuard)
  @HttpCode(200)
  autosave(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AutosaveInputSchema)) input: AutosaveInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<{ updatedAt: string }> {
    return this.posts.autosave(id, input, viewer);
  }
}
