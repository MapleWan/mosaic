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
import { Throttle } from '@nestjs/throttler';
import {
  AiCoverInputSchema,
  AiMetadataInputSchema,
  AssignSeriesInputSchema,
  AutosaveInputSchema,
  CreatePostInputSchema,
  FeedQuerySchema,
  MovePostToSpaceInputSchema,
  POST_VIEW_VISITOR_COOKIE,
  PostListQuerySchema,
  SummarizePostInputSchema,
  UpdatePostInputSchema,
  VisibilityInputSchema,
  type AiCoverInput,
  type AiCoverResultDto,
  type AiMetadataInput,
  type AiMetadataResultDto,
  type AssignSeriesInput,
  type AssignSeriesResultDto,
  type AutosaveInput,
  type CreatePostInput,
  type FeedQuery,
  type MovePostToSpaceInput,
  type Paginated,
  type PostDetailDto,
  type PostListItemDto,
  type PostListQuery,
  type PostViewResultDto,
  type SummarizePostInput,
  type SummarizePostResultDto,
  type UpdatePostInput,
  type Viewer,
  type VisibilityInput,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { parseCookies, type ViewerRequest } from '../../common/http/request-context.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AiCoverService } from './ai-cover.service.js';
import { AiWritingService } from './ai-writing.service.js';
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
  constructor(
    private readonly posts: PostsService,
    private readonly aiWriting: AiWritingService,
    private readonly aiCover: AiCoverService,
  ) {}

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

  /**
   * 迁移文章到另一个自己的空间。
   *
   * slug 会按目标空间重新分配（撞名自动追加后缀），系列归属清空，
   * 标签按名字在目标空间重建，封面图跟着换空间。
   */
  @Patch(':id/space')
  @UseGuards(SessionGuard)
  moveToSpace(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MovePostToSpaceInputSchema)) input: MovePostToSpaceInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<PostDetailDto> {
    return this.posts.moveToSpace(id, input.targetSpaceId, viewer);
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

  /**
   * AI 生成摘要：编辑器「用 AI 生成」按钮的入口。
   *
   * 不拉库、不拉当前已保存的正文——前端把当前编辑区的 title/contentMd 一起提交，
   * 避免自动保存 1.5s 防抖新内容未落库时拿到旧正文。服务端不往 posts 表写入，
   * 不写 AgentRun / AgentProposal（一次工具调用不值得往审计里塞一行）。
   *
   * 不挂 AgentsEnabledGuard：那是多智能体平台的总开关，摘要属于编辑器内置辅助
   * 功能，只要用户自己配了 LLM 就应该能用。未配模型时 ChatModelFactory 抛 503。
   */
  @Post('summarize')
  @UseGuards(SessionGuard)
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  summarize(
    @Body(new ZodValidationPipe(SummarizePostInputSchema)) input: SummarizePostInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SummarizePostResultDto> {
    // 本轮不接客户端断连（ViewerRequest 无 abortSignal），仅靠服务端 30s 超时收口；
    // 真需要时可以在 controller 里包一个 AbortController + res.on('close')。
    return this.aiWriting.summarize(viewer, input);
  }

  /**
   * AI 生成 URL 别名与标签候选。
   *
   * 与 summarize 同构：前端提交当前编辑区内容，服务端不拉库、不落库、不写审计，
   * 只回候选值；采纳与否由用户在编辑器里决定。
   *
   * 不挂 AgentsEnabledGuard：这是编辑器内置辅助，不是多智能体平台的一部分。
   */
  @Post('ai-metadata')
  @UseGuards(SessionGuard)
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  aiMetadata(
    @Body(new ZodValidationPipe(AiMetadataInputSchema)) input: AiMetadataInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AiMetadataResultDto> {
    return this.aiWriting.suggestMetadata(viewer, input);
  }

  /**
   * AI 生成封面：标题 + 摘要 → 文生图 → 转存图片库，回 ImageDto 供采纳。
   *
   * 与 summarize / ai-metadata 同构：不写 posts 表，采纳由编辑器写 meta.cover。
   * 区别是生图有真实成本且慢（10~60s），限流收紧到 4 次/分钟；
   * 未配文生图模型时 ImageGenClientService 抛 503，上游失败抛 502。
   */
  @Post('ai-cover')
  @UseGuards(SessionGuard)
  @HttpCode(200)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  aiCoverGenerate(
    @Body(new ZodValidationPipe(AiCoverInputSchema)) input: AiCoverInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AiCoverResultDto> {
    return this.aiCover.generateCover(viewer, input);
  }
}
