/**
 * PAT Bearer 认证守卫：外部 harness 与 CLI 通过 Authorization: Bearer msc_xxx 访问。
 *
 * 与 SessionGuard 互斥——PAT 不能访问会话制 API，会话不能访问 PAT 专用端点。
 * 失败统一 401，不泄露资产存在性（对齐需求 FR-B4）。
 */

import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ErrorCode, PAT_PREFIX } from '@maple/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { hashSessionToken } from './session-token.js';
import { authenticatedViewer } from './viewer.js';
import { readHeader, type ViewerRequest } from '../http/request-context.js';

@Injectable()
export class PatGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ViewerRequest>();
    const authHeader = readHeader(req.headers, 'authorization');

    if (!authHeader?.startsWith('Bearer ')) {
      throw this.unauthorized();
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token.startsWith(PAT_PREFIX)) {
      throw this.unauthorized();
    }

    const tokenHash = hashSessionToken(token);

    const pat = await this.prisma.personalAccessToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarImageId: true,
            defaultSpaceId: true,
            disabledAt: true,
          },
        },
      },
    });

    if (!pat) {
      throw this.unauthorized();
    }

    // 已吊销
    if (pat.revokedAt) {
      throw this.unauthorized();
    }

    // 已过期
    if (pat.expiresAt && pat.expiresAt <= new Date()) {
      throw this.unauthorized();
    }

    // 用户已被禁用
    if (pat.user.disabledAt) {
      throw this.unauthorized();
    }

    // 设置 viewer 和 patTokenId
    req.viewer = authenticatedViewer(pat.user);
    req.patTokenId = pat.id;
    req.patUserId = pat.userId;

    // 异步更新 lastUsedAt（fire-and-forget，不阻断请求）
    this.prisma.personalAccessToken
      .update({ where: { id: pat.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {
        /* 静默：审计更新失败不影响业务 */
      });

    return true;
  }

  private unauthorized(): UnauthorizedException {
    return new UnauthorizedException({
      statusCode: 401,
      code: ErrorCode.UNAUTHORIZED,
      message: '无效或已过期的访问令牌',
    });
  }
}
