import {
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { hash as hashPassword } from '@node-rs/argon2';
import {
  ErrorCode,
  type AcceptInviteInput,
  type AcceptInviteResultDto,
  type InviteInfoDto,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { SessionService, type SessionMeta } from '../../common/auth/session.service.js';
import { hashSessionToken } from '../../common/auth/session-token.js';
import { authenticatedViewer } from '../../common/auth/viewer.js';
import { findAvailableSlug, randomSlug } from '../../common/slug/slug.util.js';

/**
 * 邀请注册（公开通道）：
 * - 管理员在 /admin 生成一次性邀请链接（库内只存 token SHA-256）；
 * - 受邀人凭 token 设置用户名密码，注册即登录，并自动获得一个私密个人空间。
 */
@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  /** 邀请链接是否仍可用：无效 / 已用 / 已撤销 / 已过期统一 valid=false，不区分原因 */
  async info(token: string): Promise<InviteInfoDto> {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: { expiresAt: true, usedAt: true, revokedAt: true },
    });
    if (!invitation || invitation.usedAt || invitation.revokedAt) {
      return { valid: false };
    }
    if (invitation.expiresAt.getTime() <= Date.now()) {
      return { valid: false };
    }
    return { valid: true, expiresAt: invitation.expiresAt.toISOString() };
  }

  /**
   * 接受邀请：创建用户 + 私密个人空间 + 认领邀请（同一事务），
   * 随后直接建会话返回 viewer（注册即登录）。
   */
  async accept(
    token: string,
    input: AcceptInviteInput,
    meta: SessionMeta,
  ): Promise<{ result: AcceptInviteResultDto; sessionToken: string }> {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: { id: true, expiresAt: true, usedAt: true, revokedAt: true },
    });
    if (!invitation || invitation.revokedAt) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '邀请链接无效',
      });
    }
    if (invitation.usedAt) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: '邀请链接已被使用',
      });
    }
    if (invitation.expiresAt.getTime() <= Date.now()) {
      throw new GoneException({
        statusCode: 410,
        code: ErrorCode.SHARE_EXPIRED,
        message: '邀请链接已过期，请联系管理员重新生成',
      });
    }

    const clash = await this.prisma.user.findUnique({
      where: { username: input.username },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: '该用户名已被占用，请换一个',
      });
    }

    const passwordHash = await hashPassword(input.password, {
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    const spaceSlug = await this.allocateSpaceSlug(input.username);

    const userId = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { username: input.username, passwordHash },
        select: { id: true },
      });

      await tx.space.create({
        data: {
          slug: spaceSlug,
          name: `${input.username} 的空间`,
          description: '',
          // 个人空间默认私密，由用户自行在设置里切换公开
          visibility: 'private',
          ownerId: user.id,
          sortOrder: 0,
        },
        select: { id: true },
      });

      // 条件更新认领邀请：并发双击时只有一个事务能改到行，其余整体回滚
      const claimed = await tx.invitation.updateMany({
        where: { id: invitation.id, usedAt: null, revokedAt: null },
        data: { usedAt: new Date(), usedById: user.id },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({
          statusCode: 409,
          code: ErrorCode.CONFLICT,
          message: '邀请链接已被使用',
        });
      }

      return user.id;
    });

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, username: true, displayName: true },
    });
    const viewer: Viewer = authenticatedViewer(user);
    const session = await this.sessions.create(userId, meta);
    this.logger.log(`邀请注册成功：${user.username}`);

    return {
      result: { viewer, spaceSlug },
      sessionToken: session.token,
    };
  }

  /** 个人空间 slug 优先取用户名；被占用则追加后缀，兜底随机 */
  private async allocateSpaceSlug(username: string): Promise<string> {
    const found = await this.prisma.space.findUnique({
      where: { slug: username },
      select: { id: true },
    });
    if (!found) {
      return username;
    }
    return findAvailableSlug(`${username}-space`, async (candidate) => {
      const clash = await this.prisma.space.findUnique({
        where: { slug: candidate },
        select: { id: true },
      });
      return clash !== null;
    }).then(async (slug) => slug ?? randomSlug('space'));
  }
}
