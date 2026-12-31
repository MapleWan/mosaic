import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  ErrorCode,
  DEFAULT_AGENT_POST_CONTENT_CHARS,
  MAX_AGENT_POST_CONTENT_CHARS,
  MAX_POST_ACTIVITY_ITEMS,
  MAX_POST_LIST_ITEMS,
  MAX_POST_SEARCH_ITEMS,
  type AssignSeriesInput,
  type AssignSeriesResultDto,
  type AutosaveInput,
  type CreatePostInput,
  type FeedQuery,
  type Paginated,
  type PostActivityDto,
  type PostContentDto,
  type PostDetailDto,
  type PostListDto,
  type PostListItemDto,
  type PostListQuery,
  type PostSearchDto,
  type PostViewResultDto,
  type UpdatePostInput,
  type Viewer,
  type Visibility,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { selectProvidedFields } from '../../common/patch/provided-fields.js';
import { PostAccessService } from '../../common/visibility/post-access.service.js';
import { SpaceAccessService } from '../../common/visibility/space-access.service.js';
import { dayRangeInZone, isInDayRange, parseUtcDay, todayInAppZone } from '../../common/date/day-range.js';
import { findAvailableSlug, normalizeSlug, slugifyName, slugifyTitle } from '../../common/slug/slug.util.js';
import { addReferences } from '../personal-knowledge/records.js';
import { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { SearchIndexService } from '../search/search-index.service.js';
import { SpacesService } from '../spaces/spaces.service.js';
import {
  AUTOSAVE_CONFLICT_MESSAGE,
  applyAutosave,
  parseAutosaveUpdatedAt,
  pickAutosaveFields,
  type AutosaveStore,
} from './autosave.util.js';
import {
  POST_DETAIL_SELECT,
  POST_LIST_SELECT,
  POST_NEIGHBOR_SELECT,
  toPostDetailDto,
  toPostListItemDto,
  type PostDetailRecord,
  type PostNeighborRecord,
} from './post.mapper.js';
import type { Prisma } from '../../generated/prisma/client.js';

interface SeriesResolution {
  seriesId: string | null;
  seriesOrder: number | null;
}

/** 修改类接口需要的最小文章信息（含所在空间归属，供 assertWritable） */
interface PostRef {
  id: string;
  spaceId: string;
  slug: string;
  title: string;
  status: 'draft' | 'published';
  publishedAt: Date | null;
  visibility: 'public' | 'private';
  coverImageId: string | null;
  space: { visibility: 'public' | 'private'; ownerId: string };
}

/**
 * 文章读写。
 *
 * 可见性唯一入口：所有查询都拼 PostAccessService.whereFor(viewer) 的结果，
 * 详情再走 assertReadable，保证私密 / 草稿对无权访问者一律 404（绝不 403）。
 * 写操作（create / update / remove / 可见性 / 系列归集 / autosave）要求
 * viewer 是所在空间的 owner；管理员不从主站通道访问内容（另走 /admin）。
 */
@Injectable()
export class PostsService {
  private readonly logger = new Logger(PostsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly spaces: SpacesService,
    private readonly postAccess: PostAccessService,
    private readonly spaceAccess: SpaceAccessService,
    private readonly searchIndex: SearchIndexService,
    private readonly knowledgeIndex: KnowledgeIndexService,
  ) {}

  async list(
    spaceSlug: string,
    query: PostListQuery,
    viewer: Viewer,
  ): Promise<Paginated<PostListItemDto>> {
    const space = await this.spaces.requireReadable(spaceSlug, viewer);

    const where: Prisma.PostWhereInput = {
      spaceId: space.id,
      ...this.postAccess.whereFor(viewer),
    };
    // 与访问控制取交集，不能覆盖匿名访问者的 visibility 条件。
    if (query.visibility) {
      where.AND = [{ visibility: query.visibility }];
    }
    if (query.tagSlug) {
      where.postTags = { some: { tag: { slug: query.tagSlug } } };
    }
    if (query.seriesSlug) {
      where.series = { slug: query.seriesSlug };
    }
    // 批量挑选系列文章用：只看尚未归集任何系列的文章（只收窄结果集，不影响可见性）
    if (query.noSeries === 'true') {
      where.series = null;
    }
    // 匿名请求里的 status 一律忽略：whereFor 已锁定 published，
    // 若直接覆盖会把草稿泄露给匿名访客。登录用户带 status 也安全：
    // whereFor 的 OR 里公开分支要求 published，草稿分支只命中自己的空间
    if (query.status && viewer.canEdit) {
      where.status = query.status;
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.post.count({ where }),
      this.prisma.post.findMany({
        where,
        select: POST_LIST_SELECT,
        orderBy: [
          { publishedAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
        ],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items: rows.map((row) => toPostListItemDto(row, viewer)),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  /**
   * 首页聚合 feed：全体用户的公开已发布文章，按发布时间倒序。
   * 固定走 publicWhere（即使登录也不混入他人草稿）；author 可选过滤复用个人主页。
   */
  async listFeed(query: FeedQuery, viewer: Viewer): Promise<Paginated<PostListItemDto>> {
    // 必须用 AND 数组组合：对象展开会让 author 分支的 space 键整体覆盖
    // publicWhere 的 space: { visibility: 'public' }，私密空间里的公开文章就漏出来
    const where: Prisma.PostWhereInput = {
      AND: [
        this.postAccess.publicWhere(),
        ...(query.author ? [{ space: { owner: { username: query.author } } }] : []),
      ],
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.post.count({ where }),
      this.prisma.post.findMany({
        where,
        select: POST_LIST_SELECT,
        orderBy: [
          { publishedAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
        ],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items: rows.map((row) => toPostListItemDto(row, viewer, { includeAuthor: true })),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  async getDetail(
    spaceSlug: string,
    postSlug: string,
    viewer: Viewer,
  ): Promise<PostDetailDto> {
    // 先校验空间本身，私有空间对匿名直接 404，不暴露文章是否存在
    const space = await this.spaces.requireReadable(spaceSlug, viewer);
    const post = await this.prisma.post.findUnique({
      where: { spaceId_slug: { spaceId: space.id, slug: postSlug } },
      select: POST_DETAIL_SELECT,
    });
    this.postAccess.assertReadable(post, viewer);

    const [prev, next] = await Promise.all([
      this.findNeighbor(post, 'prev', viewer),
      this.findNeighbor(post, 'next', viewer),
    ]);

    // 阅读量写入与详情 GET 解耦：GET 必须无副作用，否则 Next.js Link 预取 /
    // generateMetadata 等非真实阅读的请求会把所有文章的阅读量刷高。
    return toPostDetailDto(post, viewer, prev, next);
  }

  /**
   * 记录一次文章阅读并返回最新累计值，由文章详情页客户端显式上报触发。
   *
   * 先走与详情相同的可读性校验（不可读一律 404，不泄露存在性），
   * 再由 recordView 按 (postId, viewerKey, day) 去重写入。
   */
  async trackView(
    spaceSlug: string,
    postSlug: string,
    viewer: Viewer,
    meta?: { visitorId?: string; ip?: string; userAgent?: string },
  ): Promise<PostViewResultDto> {
    const space = await this.spaces.requireReadable(spaceSlug, viewer);
    const post = await this.prisma.post.findUnique({
      where: { spaceId_slug: { spaceId: space.id, slug: postSlug } },
      select: {
        id: true,
        viewCount: true,
        status: true,
        visibility: true,
        space: { select: { visibility: true, ownerId: true } },
      },
    });
    this.postAccess.assertReadable(post, viewer);
    return this.recordView(post, viewer, meta);
  }

  /**
   * 记录一次文章阅读：
   * - owner 自己访问直接跳过（不计、不写行）；
   * - 其它情况按 (postId, viewerKey, day) 尝试插入 post_views，
   *   P2002 唯一冲突视为当日已计过，静默返回 counted=false；
   * - 新增明细与 posts.view_count 自增放在同一事务里，
   *   确保累计值永远等于 post_views 行数（排查时可以直接对账）。
   *
   * viewerKey 不落原始访客标识 / IP / UA：
   * - 登录用户按 userId；
   * - 匿名优先按浏览器访客 Cookie（maple_vid）哈希——详情 GET 走的是 Next 服务端，
   *   API 看到的 ip/ua 是 Next 容器的而非终端访客的，不能用来区分匿名访客；
   * - 访客标识缺失时退化到 sha256(ip|ua)。
   */
  private async recordView(
    post: { id: string; viewCount: number; space: { ownerId: string } },
    viewer: Viewer,
    meta?: { visitorId?: string; ip?: string; userAgent?: string },
  ): Promise<PostViewResultDto> {
    if (post.space.ownerId && post.space.ownerId === viewer.user?.id) {
      return { viewCount: post.viewCount, counted: false };
    }
    const viewerKey = this.buildViewerKey(viewer, meta);
    const day = parseUtcDay(todayInAppZone());
    if (!day) return { viewCount: post.viewCount, counted: false };

    try {
      const [, updated] = await this.prisma.$transaction([
        this.prisma.postView.create({
          data: { postId: post.id, viewerKey, day },
        }),
        this.prisma.post.update({
          where: { id: post.id },
          data: { viewCount: { increment: 1 } },
          select: { viewCount: true },
        }),
      ]);
      return { viewCount: updated.viewCount, counted: true };
    } catch (error) {
      // PrismaClientKnownRequestError 用 duck-typing 判码，与 share.service.ts 同口径，
      // 避免把顶部 `import type { Prisma }` 升级成值依赖。
      if ((error as { code?: unknown })?.code === 'P2002') {
        return { viewCount: post.viewCount, counted: false };
      }
      this.logger.warn(
        `recordView failed for post=${post.id}: ${
          (error as Error | undefined)?.message ?? String(error)
        }`,
      );
      return { viewCount: post.viewCount, counted: false };
    }
  }

  /**
   * 登录用户按 userId 去重；匿名按浏览器访客标识哈希去重，缺失时退化 ip|ua 哈希。
   * 长度可控且不落原始标识 / PII。
   */
  private buildViewerKey(
    viewer: Viewer,
    meta?: { visitorId?: string; ip?: string; userAgent?: string },
  ): string {
    if (viewer.user?.id) return `u:${viewer.user.id}`;
    const visitorId = meta?.visitorId?.trim();
    if (visitorId && /^[A-Za-z0-9_-]{8,64}$/.test(visitorId)) {
      const digest = createHash('sha256').update(visitorId).digest('hex').slice(0, 32);
      return `a:v:${digest}`;
    }
    const digest = createHash('sha256')
      .update(`${meta?.ip ?? ''}|${meta?.userAgent ?? ''}`)
      .digest('hex')
      .slice(0, 32);
    return `a:${digest}`;
  }

  /**
   * 某一天的文章活动：当前用户自己空间里、当天有变动的文章。
   *
   * 用途是给智能体生成每日日志当素材，因此只给标题、状态与短摘录，不回正文全文；
   * 归属靠 `space.ownerId` 收窄，别人的文章一律不出现（哪怕是公开文章）。
   */
  async listActivity(
    viewer: Viewer,
    query: { day?: string; limit?: number } = {},
  ): Promise<PostActivityDto> {
    const userId = viewer.user?.id;
    if (!viewer.authenticated || !userId) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '需要登录后才能查看文章动态',
      });
    }

    const day = query.day ?? todayInAppZone();
    const range = dayRangeInZone(day);
    if (!range) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '日期不合法，应为真实存在的 YYYY-MM-DD',
      });
    }

    const limit = Math.min(
      Math.max(query.limit ?? MAX_POST_ACTIVITY_ITEMS, 1),
      MAX_POST_ACTIVITY_ITEMS,
    );

    const rows = await this.prisma.post.findMany({
      where: {
        space: { ownerId: userId },
        updatedAt: { gte: range.start, lt: range.end },
      },
      select: {
        id: true,
        title: true,
        slug: true,
        status: true,
        visibility: true,
        summary: true,
        contentMd: true,
        updatedAt: true,
        publishedAt: true,
        space: { select: { slug: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });

    return {
      day,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        spaceSlug: row.space.slug,
        status: row.status,
        visibility: row.visibility,
        updatedAt: row.updatedAt.toISOString(),
        publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
        publishedToday: isInDayRange(row.publishedAt, range),
        excerpt: buildExcerpt(row.summary, row.contentMd),
      })),
    };
  }

  /**
   * 智能体深读单篇文章的正文。
   *
   * 与 listActivity 的分工：那边是「今天动了哪几篇」的批量素材，只给短摘录；
   * 这里按用户点名的单篇取 Markdown 原文，让「这篇里怎么写的 / 改第二节 / 照着原文续写」
   * 有事实来源。归属仍然靠 `space.ownerId` 收窄（别人的文章即使公开也不读），
   * 查不到一律 404，与 PostAccessService 「不泄露存在性」的口径一致。
   *
   * 正文按字符窗口切片返回而不是一次全给：一次全量塞进去会把同轮其它上下文挤没，
   * 游标（nextFrom）交给模型自己推进。
   */
  async readContent(
    viewer: Viewer,
    ref: { postId?: string; spaceSlug?: string; slug?: string },
    window: { from?: number; maxChars?: number } = {},
  ): Promise<PostContentDto> {
    const userId = viewer.user?.id;
    if (!viewer.authenticated || !userId) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '需要登录后才能读取文章内容',
      });
    }
    const spaceSlug = ref.spaceSlug?.trim();
    const postSlug = ref.slug?.trim();
    if (!ref.postId && !(spaceSlug && postSlug)) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '需要提供 postId，或者 spaceSlug 与 slug 两个字段',
      });
    }

    const maxChars = Math.min(
      Math.max(Math.floor(window.maxChars ?? DEFAULT_AGENT_POST_CONTENT_CHARS), 1),
      MAX_AGENT_POST_CONTENT_CHARS,
    );

    // 必须用 AND 数组组合：对象展开会让 postId 分支的键与 space 归属条件互相覆盖
    const post = await this.prisma.post.findFirst({
      where: {
        AND: [
          { space: { ownerId: userId } },
          ref.postId
            ? { id: ref.postId }
            : { space: { slug: spaceSlug }, slug: postSlug },
        ],
      },
      select: {
        id: true,
        title: true,
        slug: true,
        status: true,
        visibility: true,
        summary: true,
        contentMd: true,
        updatedAt: true,
        publishedAt: true,
        space: { select: { slug: true } },
      },
    });
    if (!post) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '没有找到对应的文章',
      });
    }

    const content = post.contentMd;
    const from = Math.min(Math.max(Math.floor(window.from ?? 0), 0), content.length);
    const to = Math.min(from + maxChars, content.length);

    return {
      id: post.id,
      title: post.title,
      slug: post.slug,
      spaceSlug: post.space.slug,
      status: post.status,
      visibility: post.visibility,
      updatedAt: post.updatedAt.toISOString(),
      publishedAt: post.publishedAt ? post.publishedAt.toISOString() : null,
      summary: post.summary,
      content: content.slice(from, to),
      totalChars: content.length,
      from,
      nextFrom: to < content.length ? to : null,
    };
  }

  /**
   * 按标题 / 摘要关键词在当前用户自己的空间里找文章（智能体 posts.search 的服务层）。
   *
   * 为什么需要它：listActivity 只看当天动过的文章，用户说「我那篇讲 X 的」时模型
   * 既没 id 也没 slug，只能先把候选捞出来再决定读哪一篇。
   *
   * 与站内 SearchService 的区别是刻意的：那边是全站全文检索（tsvector + zhparser，
   * 也含别人的公开文章），这里只在自己的空间里做子串匹配 —— 智能体接下来要拿 id
   * 调 readContent，搜出一堆读不到的文章等于给模型挖坑。
   * 匹配口径与 admin-content / 会话列表一致走 Prisma contains + insensitive：
   * 关键词里的 % 与 _ 不会被转义（只会放宽匹配，不影响归属收窄），而正文检索本来就该走索引那一路。
   */
  async searchForAgent(
    viewer: Viewer,
    query: { q: string; spaceSlug?: string; limit?: number },
  ): Promise<PostSearchDto> {
    const userId = viewer.user?.id;
    if (!viewer.authenticated || !userId) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '需要登录后才能搜索文章',
      });
    }
    const keyword = query.q?.trim();
    if (!keyword) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '搜索关键词不能为空',
      });
    }
    const limit = Math.min(
      Math.max(query.limit ?? MAX_POST_SEARCH_ITEMS, 1),
      MAX_POST_SEARCH_ITEMS,
    );

    // space 的归属与 slug 是两个含相同嵌套键的条件，必须各占一条 AND，不能展开合并
    const where: Prisma.PostWhereInput = {
      AND: [
        { space: { ownerId: userId } },
        query.spaceSlug ? { space: { slug: query.spaceSlug.trim() } } : {},
        {
          OR: [
            { title: { contains: keyword, mode: 'insensitive' } },
            { summary: { contains: keyword, mode: 'insensitive' } },
          ],
        },
      ],
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.post.count({ where }),
      this.prisma.post.findMany({
        where,
        select: {
          id: true,
          title: true,
          slug: true,
          status: true,
          visibility: true,
          summary: true,
          contentMd: true,
          updatedAt: true,
          publishedAt: true,
          space: { select: { slug: true } },
        },
        // 用户口里「那篇」通常就是最近在改的那篇，按更新时间倒序
        orderBy: { updatedAt: 'desc' },
        take: limit,
      }),
    ]);

    return {
      query: keyword,
      total,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        spaceSlug: row.space.slug,
        status: row.status,
        visibility: row.visibility,
        updatedAt: row.updatedAt.toISOString(),
        publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
        excerpt: buildExcerpt(row.summary, row.contentMd),
      })),
    };
  }

  /**
   * 列出自己空间里的文章（智能体 posts.list 的服务层）。
   *
   * 存在的理由：用户在空间首页 / 标签页提问时，searchForAgent 要求关键词、
   * listActivity 只看当天，模型对「这个空间有什么」完全是盲区。
   * 归属口径与 searchForAgent 一致：只在自己的空间里查（省略 spaceSlug = 全部自有空间），
   * 查不到不报错只回空列表；标签按 slug 收窄，与公开列表同一关联口径。
   */
  async listForAgent(
    viewer: Viewer,
    query: { spaceSlug?: string; tag?: string; limit?: number } = {},
  ): Promise<PostListDto> {
    const userId = viewer.user?.id;
    if (!viewer.authenticated || !userId) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '需要登录后才能查看文章列表',
      });
    }
    const limit = Math.min(
      Math.max(query.limit ?? MAX_POST_LIST_ITEMS, 1),
      MAX_POST_LIST_ITEMS,
    );
    const spaceSlug = query.spaceSlug?.trim();
    const tag = query.tag?.trim();

    // 与 searchForAgent 同理：space 的归属与 slug 是两个含嵌套键的条件，各占一条 AND
    const where: Prisma.PostWhereInput = {
      AND: [
        { space: { ownerId: userId } },
        spaceSlug ? { space: { slug: spaceSlug } } : {},
        tag ? { postTags: { some: { tag: { slug: tag } } } } : {},
      ],
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.post.count({ where }),
      this.prisma.post.findMany({
        where,
        select: {
          id: true,
          title: true,
          slug: true,
          status: true,
          visibility: true,
          summary: true,
          contentMd: true,
          updatedAt: true,
          publishedAt: true,
          space: { select: { slug: true } },
        },
        // 列表页用户关心的是「最近在写什么」，与 search 同按更新时间倒序
        orderBy: { updatedAt: 'desc' },
        take: limit,
      }),
    ]);

    return {
      spaceSlug: spaceSlug || null,
      tag: tag || null,
      total,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        spaceSlug: row.space.slug,
        status: row.status,
        visibility: row.visibility,
        updatedAt: row.updatedAt.toISOString(),
        publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
        excerpt: buildExcerpt(row.summary, row.contentMd),
      })),
    };
  }

  async create(spaceSlug: string, input: CreatePostInput, viewer: Viewer): Promise<PostDetailDto> {
    // 写入入口：必须是自己的空间，他人空间与不存在同样 404
    const space = await this.spaces.requireReadable(spaceSlug, viewer);
    this.spaceAccess.assertWritable(space, viewer);
    const { seriesId, seriesOrder } = await this.resolveSeries(
      space.id,
      input.seriesId,
      input.seriesOrder,
    );
    const tagIds = await this.resolveTagIds(space.id, input.tagIds, input.tagNames);
    await this.assertCoverImage(input.coverImageId);

    const slug = await this.allocateSlug(space.id, input.slug, input.title);

    const created = await this.prisma.$transaction(async (tx) => {
      const post = await tx.post.create({
        data: {
          spaceId: space.id,
          slug,
          title: input.title,
          summary: input.summary ?? '',
          contentMd: input.contentMd,
          visibility: input.visibility,
          status: input.status,
          seriesId,
          seriesOrder,
          coverImageId: input.coverImageId ?? null,
          // 发布即写发布时间；草稿保持空值，恢复发布时再补
          publishedAt: input.status === 'published' ? new Date() : null,
        },
        select: { id: true },
      });

      if (tagIds && tagIds.length > 0) {
        await tx.postTag.createMany({
          data: tagIds.map((tagId) => ({ postId: post.id, tagId })),
          skipDuplicates: true,
        });
      }

      if (input.references?.length) {
        await addReferences(tx, viewer.user!.id, { type: 'post', id: post.id },
          input.references);
      }
      return post;
    });

    await this.searchIndex.refresh(created.id);
    this.knowledgeIndex.schedule('post', created.id);
    return this.loadDetail(created.id, viewer);
  }

  async update(id: string, input: UpdatePostInput, viewer: Viewer): Promise<PostDetailDto> {
    const existing = await this.requirePost(id, viewer);
    // PATCH 语义：只写「显式提供」的字段（selectProvidedFields 按 !== undefined 判定，
    // 空串 / 0 / false 都是合法值）。绝不把整个 input 展开进 data，
    // 也绝不依赖入参 schema 不注入默认值——正文被清空是不可逆的数据丢失。
    const patch = selectProvidedFields(input);
    const data: Prisma.PostUncheckedUpdateInput = {};

    if (patch.title !== undefined) {
      data.title = patch.title;
    }
    if (patch.summary !== undefined) {
      data.summary = patch.summary;
    }
    if (patch.contentMd !== undefined) {
      // 只有客户端显式提交了正文才写库；空串是「有意清空」而非「未提供」
      data.contentMd = patch.contentMd;
    }
    if (patch.visibility !== undefined) {
      data.visibility = patch.visibility;
    }
    if (patch.coverImageId !== undefined) {
      await this.assertCoverImage(patch.coverImageId);
      data.coverImageId = patch.coverImageId ?? null;
    }
    if (patch.seriesId !== undefined) {
      const resolved = await this.resolveSeries(existing.spaceId, patch.seriesId, patch.seriesOrder);
      data.seriesId = resolved.seriesId;
      data.seriesOrder = resolved.seriesOrder;
    } else if (patch.seriesOrder !== undefined) {
      data.seriesOrder = patch.seriesOrder;
    }
    if (patch.status !== undefined) {
      data.status = patch.status;
      if (patch.status === 'published') {
        // 首次发布补发布时间；已发布过的文章保留原发布时间
        if (!existing.publishedAt) {
          data.publishedAt = new Date();
        }
      } else {
        // 撤回草稿：清空发布时间
        data.publishedAt = null;
      }
    }
    if (patch.slug !== undefined) {
      const base = normalizeSlug(patch.slug) ?? slugifyTitle(patch.title ?? '');
      data.slug = await this.allocateSlug(
        existing.spaceId,
        base,
        patch.title ?? base,
        existing.id,
      );
    }

    const tagIds = await this.resolveTagIds(existing.spaceId, patch.tagIds, patch.tagNames);

    await this.prisma.$transaction(async (tx) => {
      await tx.post.update({ where: { id }, data });
      if (tagIds !== null) {
        // 先清旧关联再插入，保证标签集合与请求完全一致
        await tx.postTag.deleteMany({ where: { postId: id } });
        if (tagIds.length > 0) {
          await tx.postTag.createMany({
            data: tagIds.map((tagId) => ({ postId: id, tagId })),
            skipDuplicates: true,
          });
        }
      }
    });

    await this.searchIndex.refresh(id);
    this.knowledgeIndex.schedule('post', id);
    return this.loadDetail(id, viewer);
  }

  async remove(id: string, viewer: Viewer): Promise<void> {
    await this.requirePost(id, viewer);
    // PostTag 与 ShareLink 都是 onDelete: Cascade，删除文章即级联清理
    await this.prisma.post.delete({ where: { id } });
    // 知识块没有 FK 级联，必须同步清掉，否则残留可检索的悬空块
    await this.knowledgeIndex.removeSource('post', id);
  }

  async setVisibility(
    id: string,
    visibility: Visibility,
    viewer: Viewer,
  ): Promise<PostDetailDto> {
    const post = await this.requirePost(id, viewer);
    if (post.status !== 'published') {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: '草稿文章不能切换可见性，请先发布后再切换',
      });
    }

    await this.prisma.post.update({ where: { id }, data: { visibility } });
    await this.searchIndex.refresh(id);
    this.knowledgeIndex.schedule('post', id);
    return this.loadDetail(id, viewer);
  }

  /**
   * 迁移文章到另一个空间。
   *
   * 前提：当前文章所在空间与目标空间都是自己的空间。
   * 目标空间不存在或是别人的，一律 404（与其它入口一致，不泄露存在性）。
   *
   * 连带处理全部收在一个事务里，避免中间态：
   * - slug：空间内唯一（@@unique([spaceId, slug])），目标空间撞名时自动追加 -2 / -3；
   * - 系列：系列属于空间，迁移后原归属失效，清空 seriesId / seriesOrder；
   * - 标签：按名字在目标空间重建，同名的复用目标空间已有标签；
   * - 封面图：跟着文章换空间——图片库按空间筛选，匿名可读性也跟着所在空间走。
   *
   * 分享链接与空间解绑（ShareLink 关联 postId），迁移后仍然可用。
   */
  async moveToSpace(
    id: string,
    targetSpaceId: string,
    viewer: Viewer,
  ): Promise<PostDetailDto> {
    const existing = await this.requirePost(id, viewer);

    const target = await this.prisma.space.findUnique({
      where: { id: targetSpaceId },
      select: { id: true, slug: true, ownerId: true },
    });
    if (!target || target.ownerId !== viewer.user?.id) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '目标空间不存在',
      });
    }

    // 已经在目标空间：幂等返回，不做无意义的写入
    if (target.id === existing.spaceId) {
      return this.loadDetail(id, viewer);
    }

    const slug = await this.allocateSlug(target.id, existing.slug, existing.title, id);

    const currentTags = await this.prisma.postTag.findMany({
      where: { postId: id },
      select: { tag: { select: { name: true } } },
    });

    await this.prisma.$transaction(async (tx) => {
      const movedTagIds: string[] = [];
      for (const item of currentTags) {
        const name = item.tag.name.trim();
        const tagSlug = name ? slugifyName(name) : '';
        // 纯符号标签名转写为空，直接跳过
        if (!tagSlug) continue;
        const tag = await tx.tag.upsert({
          where: { spaceId_slug: { spaceId: target.id, slug: tagSlug } },
          update: {},
          create: { spaceId: target.id, name, slug: tagSlug },
          select: { id: true },
        });
        movedTagIds.push(tag.id);
      }

      await tx.postTag.deleteMany({ where: { postId: id } });
      if (movedTagIds.length > 0) {
        await tx.postTag.createMany({
          data: movedTagIds.map((tagId) => ({ postId: id, tagId })),
          skipDuplicates: true,
        });
      }

      await tx.post.update({
        where: { id },
        data: { spaceId: target.id, slug, seriesId: null, seriesOrder: null },
      });

      if (existing.coverImageId) {
        await tx.image.updateMany({
          where: { id: existing.coverImageId },
          data: { spaceId: target.id },
        });
      }
    });

    await this.searchIndex.refresh(id);
    this.knowledgeIndex.schedule('post', id);
    return this.loadDetail(id, viewer);
  }

  /**
   * 批量加入 / 移出系列。
   *
   * 全部校验先于写入，并在同一事务里逐篇落库：文章与系列不同空间时整批失败，
   * 不会出现「一半进了系列、一半没进」的中间态。正文未变，因此不刷搜索索引。
   */
  async assignSeries(input: AssignSeriesInput, viewer: Viewer): Promise<AssignSeriesResultDto> {
    // 去重后以请求里的 ids 顺序为编号顺序（findMany 的返回顺序不作依赖）
    const ids = [...new Set(input.ids)];
    const rows = await this.prisma.post.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        spaceId: true,
        visibility: true,
        space: { select: { visibility: true, ownerId: true } },
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row] as const));
    const posts = ids.map((id) => {
      const post = byId.get(id);
      // 他人文章与不存在文章回同一句批量 404，不泄露存在性
      if (!post || !viewer.user || post.space.ownerId !== viewer.user.id) {
        throw new NotFoundException({
          statusCode: 404,
          code: ErrorCode.NOT_FOUND,
          message: '部分文章不存在或已被删除，请刷新后重试',
        });
      }
      return post;
    });

    let seriesId: string | null = null;
    if (input.seriesId !== null) {
      // resolveSeries 会校验系列存在且与文章同属一个空间，不匹配直接 400
      for (const post of posts) {
        const resolved = await this.resolveSeries(post.spaceId, input.seriesId, null);
        seriesId = resolved.seriesId;
      }
    }

    // 移出系列时序号一并清空；未给 startOrder 则保 null，详情页回退到发布时间序
    const useOrder = seriesId !== null && input.startOrder !== undefined;
    const startOrder = input.startOrder ?? 0;
    await this.prisma.$transaction(
      posts.map((post, index) =>
        this.prisma.post.update({
          where: { id: post.id },
          data: {
            seriesId,
            seriesOrder: useOrder ? startOrder + index : null,
          },
        }),
      ),
    );

    return { updated: posts.length };
  }

  /** 自动保存：先做归属校验，再用 updatedAt 乐观并发（单条条件 UPDATE），冲突 409 并回传库内最新 updatedAt */
  async autosave(
    id: string,
    input: AutosaveInput,
    viewer: Viewer,
  ): Promise<{ updatedAt: string }> {
    // 归属校验前置：否则空提交分支会把他人文章的 updatedAt 回显出去
    const current = await this.prisma.post.findUnique({
      where: { id },
      select: {
        updatedAt: true,
        status: true,
        visibility: true,
        space: { select: { visibility: true, ownerId: true } },
      },
    });
    this.postAccess.assertWritable(current, viewer);

    // 同 update：只写显式提供的字段，未提交的字段保持库内原值
    const patch = selectProvidedFields(input);
    const data: Prisma.PostUncheckedUpdateInput = {};
    for (const field of pickAutosaveFields(patch)) {
      if (field === 'title' && patch.title !== undefined) {
        data.title = patch.title;
      }
      if (field === 'summary' && patch.summary !== undefined) {
        data.summary = patch.summary;
      }
      if (field === 'contentMd' && patch.contentMd !== undefined) {
        data.contentMd = patch.contentMd;
      }
    }

    if (Object.keys(data).length === 0) {
      return { updatedAt: current.updatedAt.toISOString() };
    }

    const expected = parseAutosaveUpdatedAt(input.updatedAt);
    const result = expected
      ? await applyAutosave(
          // Prisma 条件 updateMany 与 AutosaveStore 结构一致，仅参数类型更窄
          this.prisma.post as unknown as AutosaveStore,
          id,
          expected,
          data as Record<string, unknown>,
        )
      : await this.latestAutosaveState(id);

    if (!result.ok) {
      if (result.missing) {
        throw this.postNotFound();
      }
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: AUTOSAVE_CONFLICT_MESSAGE,
        details: { updatedAt: result.latestUpdatedAt.toISOString() },
      });
    }

    await this.searchIndex.refresh(id);
    this.knowledgeIndex.schedule('post', id);
    return { updatedAt: result.updatedAt.toISOString() };
  }

  /** 非法 updatedAt / 冲突时回读库内最新状态，与手工 check-then-act 的响应体保持一致 */
  private async latestAutosaveState(
    id: string,
  ): Promise<
    | { ok: false; missing: true }
    | { ok: false; missing: false; conflict: true; latestUpdatedAt: Date }
  > {
    const post = await this.prisma.post.findUnique({ where: { id }, select: { updatedAt: true } });
    if (!post) {
      return { ok: false, missing: true };
    }
    return { ok: false, missing: false, conflict: true, latestUpdatedAt: post.updatedAt };
  }

  /** 详情统一出口：修改类接口写完后都从这里回读，保证 DTO 一致 */
  private async loadDetail(id: string, viewer: Viewer): Promise<PostDetailDto> {
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: POST_DETAIL_SELECT,
    });
    this.postAccess.assertReadable(post, viewer);

    const [prev, next] = await Promise.all([
      this.findNeighbor(post, 'prev', viewer),
      this.findNeighbor(post, 'next', viewer),
    ]);

    return toPostDetailDto(post, viewer, prev, next);
  }

  /**
   * 相邻文章：
   * - 属于系列且有序号 → 同系列按 seriesOrder 相邻
   * - 否则按 publishedAt 相邻（无发布时间即孤立，返回 null）
   * 两条路径都叠加 whereFor(viewer)，匿名不会看到草稿或私密文章
   */
  private async findNeighbor(
    post: PostDetailRecord,
    direction: 'prev' | 'next',
    viewer: Viewer,
  ): Promise<PostNeighborRecord | null> {
    const isPrev = direction === 'prev';
    const base: Prisma.PostWhereInput = {
      spaceId: post.spaceId,
      id: { not: post.id },
      ...this.postAccess.whereFor(viewer),
    };

    if (post.seriesId && post.seriesOrder !== null) {
      const orderBy: Prisma.PostOrderByWithRelationInput[] = isPrev
        ? [{ seriesOrder: 'desc' }, { publishedAt: 'desc' }]
        : [{ seriesOrder: 'asc' }, { publishedAt: 'asc' }];

      return this.prisma.post.findFirst({
        where: {
          ...base,
          seriesId: post.seriesId,
          seriesOrder: isPrev ? { lt: post.seriesOrder } : { gt: post.seriesOrder },
        },
        orderBy,
        select: POST_NEIGHBOR_SELECT,
      });
    }

    if (!post.publishedAt) {
      return null;
    }

    return this.prisma.post.findFirst({
      where: {
        ...base,
        publishedAt: isPrev ? { lt: post.publishedAt } : { gt: post.publishedAt },
      },
      orderBy: { publishedAt: isPrev ? 'desc' : 'asc' },
      select: POST_NEIGHBOR_SELECT,
    });
  }

  /** 显式 slug 优先；否则标题转写；同空间冲突自动追加 -2 / -3 */
  private async allocateSlug(
    spaceId: string,
    requestedSlug: string | undefined,
    title: string,
    excludePostId?: string,
  ): Promise<string> {
    const base = requestedSlug ? (normalizeSlug(requestedSlug) ?? slugifyTitle(title)) : slugifyTitle(title);

    return findAvailableSlug(base, async (candidate) => {
      const clash = await this.prisma.post.findUnique({
        where: { spaceId_slug: { spaceId, slug: candidate } },
        select: { id: true },
      });
      return clash !== null && clash.id !== excludePostId;
    });
  }

  private async resolveSeries(
    spaceId: string,
    seriesId: string | null | undefined,
    seriesOrder: number | null | undefined,
  ): Promise<SeriesResolution> {
    if (!seriesId) {
      return { seriesId: null, seriesOrder: seriesOrder ?? null };
    }

    const series = await this.prisma.series.findUnique({
      where: { id: seriesId },
      select: { id: true, spaceId: true },
    });
    if (!series || series.spaceId !== spaceId) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '系列不属于当前空间或不存在',
      });
    }

    return { seriesId: series.id, seriesOrder: seriesOrder ?? null };
  }

  /**
   * 解析标签：
   * - 两者都未传 → 返回 null，表示「不改动标签」
   * - tagIds 必须全部属于该空间；tagNames 按 (spaceId, slug) upsert 复用旧标签
   * - 纯符号标签名转写为空，直接跳过
   */
  private async resolveTagIds(
    spaceId: string,
    tagIds: string[] | undefined,
    tagNames: string[] | undefined,
  ): Promise<string[] | null> {
    if (tagIds === undefined && tagNames === undefined) {
      return null;
    }

    const resolved = new Set<string>();

    if (tagIds && tagIds.length > 0) {
      const uniqueIds = [...new Set(tagIds)];
      const tags = await this.prisma.tag.findMany({
        where: { id: { in: uniqueIds }, spaceId },
        select: { id: true },
      });
      if (tags.length !== uniqueIds.length) {
        throw new BadRequestException({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: '存在不属于当前空间的标签',
        });
      }
      for (const tag of tags) {
        resolved.add(tag.id);
      }
    }

    for (const rawName of tagNames ?? []) {
      const name = rawName.trim();
      if (!name) {
        continue;
      }
      const slug = slugifyName(name);
      if (!slug) {
        continue;
      }
      const tag = await this.prisma.tag.upsert({
        where: { spaceId_slug: { spaceId, slug } },
        update: {},
        create: { spaceId, name, slug },
        select: { id: true },
      });
      resolved.add(tag.id);
    }

    return [...resolved];
  }

  /** 封面图必须存在，否则数据库外键会抛不可读的 500 */
  private async assertCoverImage(coverImageId: string | null | undefined): Promise<void> {
    if (!coverImageId) {
      return;
    }

    const image = await this.prisma.image.findUnique({
      where: { id: coverImageId },
      select: { id: true },
    });
    if (!image) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '封面图片不存在',
      });
    }
  }

  private async requirePost(id: string, viewer: Viewer): Promise<PostRef> {
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: {
        id: true,
        spaceId: true,
        slug: true,
        title: true,
        status: true,
        publishedAt: true,
        visibility: true,
        coverImageId: true,
        space: { select: { visibility: true, ownerId: true } },
      },
    });
    // 非 owner 与不存在的文章同样 404
    this.postAccess.assertWritable(post, viewer);
    return post;
  }

  private postNotFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '文章不存在',
    });
  }
}

/**
 * 文章活动里的短摘录：优先用作者自己写的摘要，没有就取正文开头一段。
 *
 * 只给片段而不是全文：生成日志的素材只需要知道「今天动了哪几篇、动了什么」，
 * 把全文塞进模型上下文既费 token 也让模型容易照抄原文而不是自己组织语言。
 */
function buildExcerpt(summary: string, contentMd: string): string {
  const trimmedSummary = summary.trim();
  if (trimmedSummary) {
    return trimmedSummary;
  }
  const plain = contentMd
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`\[\]()!-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 160 ? `${plain.slice(0, 160)}…` : plain;
}
