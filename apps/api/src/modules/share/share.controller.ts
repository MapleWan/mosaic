import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Throttle, SkipThrottle } from '@nestjs/throttler';
import {
  CreateShareInputSchema,
  UnlockShareInputSchema,
  type CreateShareInput,
  type PublicShareMetaDto,
  type ShareDto,
  type SharedPostDto,
  type UnlockShareInput,
  type Viewer,
} from '@maple/shared';
import { z } from 'zod';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { SHARE_UNLOCK_THROTTLE } from '../../common/throttle/throttle-policy.js';
import {
  parseCookies,
  readHeader,
  type CookieResponse,
  type ViewerRequest,
} from '../../common/http/request-context.js';
import { ShareService } from './share.service.js';
import { shareCookieOptions } from './share-token.util.js';

const ReadShareImageQuerySchema = z.object({
  variant: z.enum(['raw', 'thumb']).default('raw'),
});
type ReadShareImageQuery = z.infer<typeof ReadShareImageQuerySchema>;

/** 分享管理（仅文章 owner，挂在 /posts/:id/share） */
@Controller('posts')
export class PostShareController {
  constructor(private readonly share: ShareService) {}

  /** 私密已发布文章才能生成；公开文章 409 */
  @Post(':id/share')
  @UseGuards(SessionGuard)
  create(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateShareInputSchema)) input: CreateShareInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ShareDto> {
    return this.share.createForPost(id, input, viewer);
  }

  /** 当前有效链接或 null（不返回 passwordHash） */
  @Get(':id/share')
  @UseGuards(SessionGuard)
  get(
    @Param('id') id: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ShareDto | null> {
    return this.share.getForPost(id, viewer);
  }

  /** 撤销全部有效链接，幂等 204 */
  @Delete(':id/share')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  revoke(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.share.revokeForPost(id, viewer);
  }
}

/** 分享公开通道（/share/:token） */
@Controller('share')
export class PublicShareController {
  constructor(private readonly share: ShareService) {}

  /** 元信息：未解锁不返回标题；revoked/不存在 404，过期 410 */
  @Get(':token')
  meta(
    @Param('token') token: string,
    @Req() req: ViewerRequest,
  ): Promise<PublicShareMetaDto> {
    return this.share.getPublicMeta(token, readShareCookies(req));
  }

  /**
   * 密码校验：10 次 / 分钟 / token，第 11 次 429。
   * 限流键只含 token（不含 IP）：Next rewrites 透传的 X-Forwarded-For 由客户端控制，
   * 按 IP 分桶等于允许换头换桶；只按 token 计数反而同时满足
   * 「单链接不可被换 IP 池爆破」与「多个分享互不影响」。
   */
  @Post(':token/unlock')
  @HttpCode(200)
  @Throttle(SHARE_UNLOCK_THROTTLE)
  async unlock(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(UnlockShareInputSchema)) body: UnlockShareInput,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<{ unlocked: true }> {
    const { cookieName, cookieValue } = await this.share.unlock(token, body.password);
    // 每个分享链接独立 Cookie：同一浏览器同时解锁多个分享互不覆盖
    res.cookie(cookieName, cookieValue, shareCookieOptions());
    return { unlocked: true };
  }

  /** 正文：需要密码时 Cookie 必须匹配本文；成功返回不含 id 的 SharedPostDto */
  @Get(':token/post')
  post(
    @Param('token') token: string,
    @Req() req: ViewerRequest,
  ): Promise<SharedPostDto> {
    return this.share.getSharedPost(token, readShareCookies(req));
  }

  /**
   * 分享正文图片：分享有效 + 已解锁 + 图片被本文引用才返回，否则 404。
   * 服务端代理 S3 读取，Cache-Control 固定 private, no-store。
   * 豁免全局限流：一篇分享可能引用十几张图，计数只会把匿名阅读打成 429。
   */
  @Get(':token/images/:imageId')
  @SkipThrottle()
  async image(
    @Param('token') token: string,
    @Param('imageId') imageId: string,
    @Query(new ZodValidationPipe(ReadShareImageQuerySchema)) query: ReadShareImageQuery,
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<StreamableFile> {
    const file = await this.share.readImage(
      token,
      imageId,
      query.variant,
      readShareCookies(req),
    );

    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.contentLength));
    res.setHeader('ETag', file.etag);
    res.setHeader('Cache-Control', file.cacheControl);

    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.contentLength,
    });
  }
}

/** 读取整个 Cookie jar：分享 Cookie 按 shareId 派生名字，由服务内部按链接取用 */
function readShareCookies(req: ViewerRequest): Record<string, string> {
  return parseCookies(readHeader(req.headers, 'cookie'));
}
