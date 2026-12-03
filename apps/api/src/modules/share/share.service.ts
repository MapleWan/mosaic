import {
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hash as hashPassword, verify as verifyPassword } from '@node-rs/argon2';
import {
  ErrorCode,
  type CreateShareInput,
  type PublicShareMetaDto,
  type ShareDto,
  type SharedPostDto,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PostAccessService } from '../../common/visibility/post-access.service.js';
import { ImagesService, type ImageStream } from '../images/images.service.js';
import {
  SHARE_COOKIE_TTL_MS,
  createShareCookieValue,
  generateShareToken,
  isShareExpired,
  shareCookieName,
  verifyShareCookieValue,
} from './share-token.util.js';
import { isShareablePostState } from './share-access.util.js';
import { rewriteShareImageUrls } from './share-content.util.js';

/** token 冲突时的重试次数（256 位随机，实际不会触发，纯防御） */
const TOKEN_RETRY = 3;
/** 并发创建撞部分唯一索引（P2002）时的最多尝试次数 */
const CREATE_ATTEMPTS = 3;
/** 签名密钥最小长度：太短可被离线暴力穷举，启动即失败 */
const MIN_SECRET_LENGTH = 32;

const SHARE_SELECT = {
  id: true,
  token: true,
  passwordHash: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
} as const;

@Injectable()
export class ShareService {
  private readonly logger = new Logger(ShareService.name);
  private readonly secret: string;
  private readonly siteUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImagesService,
    private readonly postAccess: PostAccessService,
    config: ConfigService,
  ) {
    const secret = config.get<string>('SHARE_SECRET')?.trim() ?? '';
    if (secret.length < MIN_SECRET_LENGTH) {
      // 签名密钥缺失或过短时分享功能不可用：启动即失败，避免运行期静默降级
      throw new Error(
        `SHARE_SECRET 未配置或长度不足 ${MIN_SECRET_LENGTH} 个字符：可在仓库根目录 .env 中通过 \`openssl rand -hex 32\` 生成`,
      );
    }
    this.secret = secret;

    this.siteUrl = (
      config.get<string>('SITE_URL') ??
      config.get<string>('NEXT_PUBLIC_SITE_URL') ??
      'http://localhost:3000'
    ).replace(/\/+$/, '');
  }

  /**
   * 生成分享链接（仅文章 owner，限已发布文章）：
   * 先撤销该文章现存未撤销链接，再创建新链接 —— 每篇最多一个有效链接。
   * 密码用 argon2id 哈希入库，响应里绝不回传哈希。
   *
   * 并发双击「生成链接」时两边可能同时看到 0 条有效链接，随后撞部分唯一索引
   * `share_links_one_active_per_post`（P2002）；这里做有限重试，目标是两边
   * 都成功返回而不是一方 409。
   */
  async createForPost(postId: string, input: CreateShareInput, viewer: Viewer): Promise<ShareDto> {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        status: true,
        visibility: true,
        space: { select: { visibility: true, ownerId: true } },
      },
    });
    // 非 owner 与不存在的文章同样 404
    this.postAccess.assertWritable(post, viewer);
    if (!isShareablePostState(post)) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: '只有已发布的文章才能生成分享链接',
      });
    }

    const now = new Date();
    const expiresAt =
      input.expiresInDays === undefined
        ? null
        : new Date(now.getTime() + input.expiresInDays * 24 * 60 * 60 * 1000);
    const passwordHash = input.password
      ? await hashPassword(input.password, {
          memoryCost: 19_456,
          timeCost: 2,
          parallelism: 1,
        })
      : null;

    for (let attempt = 1; attempt <= CREATE_ATTEMPTS; attempt += 1) {
      const token = await this.generateUniqueToken();
      try {
        return await this.prisma.$transaction(async (tx) => {
          // 部分唯一索引保证每篇只有一个 revoked_at IS NULL；先撤销再创建
          await tx.shareLink.updateMany({
            where: { postId, revokedAt: null },
            data: { revokedAt: now },
          });
          const link = await tx.shareLink.create({
            data: {
              postId,
              token,
              passwordHash,
              expiresAt,
              createdAt: now,
            },
            select: SHARE_SELECT,
          });
          return this.toShareDto(link);
        });
      } catch (error) {
        if (!isUniqueViolation(error) || attempt >= CREATE_ATTEMPTS) {
          throw error;
        }
        this.logger.warn(`分享链接并发创建冲突（P2002），第 ${attempt} 次重试`);
      }
    }

    // 循环内要么返回要么抛出，这里仅用于满足类型收窄
    throw new Error('生成分享链接失败：重试次数耗尽');
  }

  /** 当前有效（未撤销）链接；没有则返回 null（仅文章 owner） */
  async getForPost(postId: string, viewer: Viewer): Promise<ShareDto | null> {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        status: true,
        visibility: true,
        space: { select: { visibility: true, ownerId: true } },
      },
    });
    this.postAccess.assertWritable(post, viewer);

    const link = await this.prisma.shareLink.findFirst({
      where: { postId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      select: SHARE_SELECT,
    });

    return link ? this.toShareDto(link) : null;
  }

  /** 撤销全部有效链接（仅文章 owner，幂等，204） */
  async revokeForPost(postId: string, viewer: Viewer): Promise<void> {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        status: true,
        visibility: true,
        space: { select: { visibility: true, ownerId: true } },
      },
    });
    this.postAccess.assertWritable(post, viewer);

    await this.prisma.shareLink.updateMany({
      where: { postId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * 分享入口元信息（公开）：
   * revoked / 不存在 / 文章已不可分享 → 404；过期 → 410；
   * 未解锁只返回 requiresPassword，绝不带标题。
   */
  async getPublicMeta(
    token: string,
    cookies: Record<string, string>,
  ): Promise<PublicShareMetaDto> {
    const link = await this.requireActiveLink(token);
    const unlocked = this.isUnlocked(link, this.cookieValueFor(link.id, cookies));

    return {
      requiresPassword: link.passwordHash !== null,
      unlocked,
      expired: false,
      revoked: false,
      ...(unlocked ? { title: link.post.title } : {}),
    };
  }

  /**
   * 解锁：无密码链接直接可用；有密码必须密码正确。
   * 成功返回 Cookie 名与值（每个分享链接独立 Cookie），由控制器写 HttpOnly Cookie。
   */
  async unlock(
    token: string,
    password: string | undefined,
  ): Promise<{ cookieName: string; cookieValue: string; expiresInMs: number }> {
    const link = await this.requireActiveLink(token);

    if (link.passwordHash) {
      const matches =
        typeof password === 'string' && password.length > 0
          ? await verifyPassword(link.passwordHash, password).catch(() => false)
          : false;
      if (!matches) {
        throw new UnauthorizedException({
          statusCode: 401,
          code: ErrorCode.SHARE_LOCKED,
          message: '访问密码不正确',
        });
      }
    }

    return {
      cookieName: shareCookieName(link.id),
      cookieValue: createShareCookieValue(link.id, this.secret),
      expiresInMs: SHARE_COOKIE_TTL_MS,
    };
  }

  /**
   * 分享正文：token 有效 + 需要密码时 Cookie 必须匹配本文的 shareId。
   * 正文中的图片地址在服务端重写为分享通道地址；返回体不含文章 id、作者、可见性等内部字段。
   */
  async getSharedPost(
    token: string,
    cookies: Record<string, string>,
  ): Promise<SharedPostDto> {
    const link = await this.requireActiveLink(token);
    this.assertUnlocked(link, cookies);

    const post = await this.prisma.post.findUnique({
      where: { id: link.postId },
      select: {
        title: true,
        contentMd: true,
        publishedAt: true,
        space: { select: { name: true, slug: true } },
        postTags: { select: { tag: { select: { name: true } } } },
      },
    });
    if (!post) {
      // 文章已被删除：链接随之级联删除，这里兜底返回 404
      throw this.shareNotFound();
    }

    return {
      title: post.title,
      contentMd: rewriteShareImageUrls(post.contentMd, token),
      spaceName: post.space.name,
      spaceSlug: post.space.slug,
      publishedAt: post.publishedAt?.toISOString() ?? null,
      tags: [...new Set(post.postTags.map((item) => item.tag.name))].sort((left, right) =>
        left.localeCompare(right, 'zh-Hans-CN'),
      ),
    };
  }

  /**
   * 分享通道读图：分享有效 + 已解锁 + 图片被本文引用（封面或正文），
   * 通过后由服务端代理 S3 返回，缓存固定 private, no-store。
   */
  async readImage(
    token: string,
    imageId: string,
    variant: 'raw' | 'thumb',
    cookies: Record<string, string>,
  ): Promise<ImageStream> {
    const link = await this.requireActiveLink(token);
    this.assertUnlocked(link, cookies);

    const post = await this.prisma.post.findUnique({
      where: { id: link.postId },
      select: { contentMd: true, coverImageId: true },
    });
    if (!post) {
      throw this.shareNotFound();
    }

    return this.images.readShared(imageId, variant, post);
  }

  /**
   * 是否已解锁：无密码链接恒为 true；有密码必须 Cookie 签名有效**且** shareId 匹配，
   * 避免用一个分享的解锁 Cookie 去读另一个分享。
   */
  isUnlocked(
    link: { id: string; passwordHash: string | null },
    cookieValue: string | undefined,
  ): boolean {
    if (!link.passwordHash) {
      return true;
    }
    return this.isUnlockedByCookie(link.id, cookieValue);
  }

  private assertUnlocked(
    link: { id: string; passwordHash: string | null },
    cookies: Record<string, string>,
  ): void {
    if (!this.isUnlocked(link, this.cookieValueFor(link.id, cookies))) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.SHARE_LOCKED,
        message: '请先输入访问密码',
      });
    }
  }

  /** 按 shareId 派生 Cookie 名读取：同一浏览器多个分享互不覆盖 */
  private cookieValueFor(shareId: string, cookies: Record<string, string>): string | undefined {
    return cookies[shareCookieName(shareId)];
  }

  private isUnlockedByCookie(shareId: string, cookieValue: string | undefined): boolean {
    const payload = verifyShareCookieValue(cookieValue, this.secret);
    return payload !== null && payload.shareId === shareId;
  }

  /**
   * 校验分享链接可用性：不存在 / 已撤销 → 404；文章已撤稿（转 draft）→ 404
   * （与撤销同一语义，不暴露文章当前状态）；已过期 → 410。
   */
  private async requireActiveLink(token: string): Promise<{
    id: string;
    postId: string;
    passwordHash: string | null;
    post: { title: string; status: 'draft' | 'published'; visibility: 'public' | 'private' };
  }> {
    const link = await this.prisma.shareLink.findUnique({
      where: { token },
      select: {
        id: true,
        postId: true,
        passwordHash: true,
        expiresAt: true,
        revokedAt: true,
        post: { select: { title: true, status: true, visibility: true } },
      },
    });

    // 已撤销与不存在返回同一个 404，避免探测「这个 token 曾经存在过」
    if (!link || link.revokedAt !== null) {
      throw this.shareNotFound();
    }
    if (!isShareablePostState(link.post)) {
      throw this.shareNotFound();
    }
    if (isShareExpired(link.expiresAt)) {
      throw new GoneException({
        statusCode: 410,
        code: ErrorCode.SHARE_EXPIRED,
        message: '分享链接已过期，请联系作者重新生成',
      });
    }

    return {
      id: link.id,
      postId: link.postId,
      passwordHash: link.passwordHash,
      post: link.post,
    };
  }

  private async generateUniqueToken(): Promise<string> {
    for (let attempt = 0; attempt < TOKEN_RETRY; attempt += 1) {
      const token = generateShareToken();
      const clash = await this.prisma.shareLink.findUnique({
        where: { token },
        select: { id: true },
      });
      if (!clash) {
        return token;
      }
      this.logger.warn('分享 token 冲突，重新生成');
    }

    throw new Error('生成分享 token 失败：连续冲突次数过多');
  }

  private toShareDto(link: {
    token: string;
    passwordHash: string | null;
    expiresAt: Date | null;
    createdAt: Date;
  }): ShareDto {
    return {
      token: link.token,
      url: `${this.siteUrl}/s/${link.token}`,
      hasPassword: link.passwordHash !== null,
      expiresAt: link.expiresAt?.toISOString() ?? null,
      createdAt: link.createdAt.toISOString(),
    };
  }

  private shareNotFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '分享链接不存在或已失效',
    });
  }
}

/** Prisma 部分唯一索引冲突（并发创建撞索引） */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
