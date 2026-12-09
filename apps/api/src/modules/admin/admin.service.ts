import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { hash as hashPassword } from '@node-rs/argon2';
import {
  ErrorCode,
  type AdminResetUserPasswordInput,
  type AdminStatsDto,
  type AdminUserListItemDto,
  type AdminUserListQuery,
  type CreateInvitationInput,
  type InvitationDto,
  type InvitationStatus,
  type Paginated,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { generateSessionToken, hashSessionToken } from '../../common/auth/session-token.js';

/** 邀请列表一次性返回的最大条数（后台不做分页，历史够看即可） */
const INVITATION_LIST_LIMIT = 100;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 后台用户 / 邀请 / 概览统计。
 * 管理员不经可见性服务：这里的查询刻意不过滤归属与可见性（全量口径）。
 */
@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------- 站点用户 ----------

  async listUsers(query: AdminUserListQuery): Promise<Paginated<AdminUserListItemDto>> {
    const where = query.q
      ? {
          OR: [
            { username: { contains: query.q, mode: 'insensitive' as const } },
            { displayName: { contains: query.q, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          username: true,
          displayName: true,
          createdAt: true,
          disabledAt: true,
          _count: { select: { spaces: true } },
        },
        orderBy: { createdAt: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    // postCount 需要 space→post 两级聚合，按当前页用户批量查，避免 N+1
    const userIds = users.map((user) => user.id);
    const postCountByUserId = await this.countPostsByOwner(userIds);

    return {
      items: users.map((user) => ({
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        createdAt: user.createdAt.toISOString(),
        disabledAt: user.disabledAt?.toISOString() ?? null,
        spaceCount: user._count.spaces,
        postCount: postCountByUserId.get(user.id) ?? 0,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  /** 禁用 / 启用；禁用同时清空该用户全部会话（会话立即失效） */
  async setUserDisabled(id: string, disabled: boolean): Promise<AdminUserListItemDto> {
    await this.requireUser(id);
    await this.prisma.user.update({
      where: { id },
      data: { disabledAt: disabled ? new Date() : null },
    });
    if (disabled) {
      await this.prisma.session.deleteMany({ where: { userId: id } });
    }
    return this.getUserItem(id);
  }

  /**
   * 重置站点用户密码：管理员直接指定新密码，不校验旧密码。
   * 重置后立即清空该用户全部会话——密码已被换掉，旧登录态不应继续有效。
   */
  async resetUserPassword(id: string, input: AdminResetUserPasswordInput): Promise<void> {
    await this.requireUser(id);

    const passwordHash = await hashPassword(input.newPassword, {
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    await this.prisma.user.update({
      where: { id },
      // 置「必须改密」标记：用户拿到的是临时密码，登录后必须自行设置新密码
      data: { passwordHash, mustChangePassword: true },
    });
    await this.prisma.session.deleteMany({ where: { userId: id } });
  }

  /**
   * 删除用户：名下仍有空间或图片时 409，提示先在后台清理内容；
   * 不做级联删库——内容删除是不可逆操作，必须由管理员显式发起。
   */
  async deleteUser(id: string): Promise<void> {
    await this.requireUser(id);
    const [spaceCount, imageCount] = await Promise.all([
      this.prisma.space.count({ where: { ownerId: id } }),
      this.prisma.image.count({ where: { ownerId: id } }),
    ]);
    if (spaceCount > 0 || imageCount > 0) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: `该用户仍有 ${spaceCount} 个空间 / ${imageCount} 张图片，请先在后台删除其内容`,
      });
    }
    // sessions 级联删除；invitations.usedById 为 SetNull
    await this.prisma.user.delete({ where: { id } });
  }

  // ---------- 邀请 ----------

  async createInvitation(adminId: string, input: CreateInvitationInput): Promise<InvitationDto> {
    const token = generateSessionToken();
    const invitation = await this.prisma.invitation.create({
      data: {
        tokenHash: hashSessionToken(token),
        createdById: adminId,
        expiresAt: new Date(Date.now() + input.expiresInDays * DAY_MS),
      },
      select: INVITATION_SELECT,
    });
    // 明文 token 只在这一次响应里出现，列表不再返回
    return { ...toInvitationDto(invitation), token };
  }

  async listInvitations(): Promise<InvitationDto[]> {
    const invitations = await this.prisma.invitation.findMany({
      select: INVITATION_SELECT,
      orderBy: { createdAt: 'desc' },
      take: INVITATION_LIST_LIMIT,
    });
    return invitations.map(toInvitationDto);
  }

  /** 撤销邀请：已用 409；已撤销幂等成功 */
  async revokeInvitation(id: string): Promise<void> {
    const invitation = await this.prisma.invitation.findUnique({
      where: { id },
      select: { id: true, usedAt: true, revokedAt: true },
    });
    if (!invitation) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '邀请不存在',
      });
    }
    if (invitation.usedAt) {
      throw new ConflictException({
        statusCode: 409,
        code: ErrorCode.CONFLICT,
        message: '邀请已被使用，不能撤销',
      });
    }
    if (invitation.revokedAt) {
      return;
    }
    await this.prisma.invitation.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
  }

  // ---------- 概览 ----------

  async stats(): Promise<AdminStatsDto> {
    const [users, spaces, posts, publishedPosts, invitationsPending, invitationsUsed] =
      await Promise.all([
        this.prisma.user.count(),
        this.prisma.space.count(),
        this.prisma.post.count(),
        this.prisma.post.count({ where: { status: 'published' } }),
        this.prisma.invitation.count({
          where: { usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        }),
        this.prisma.invitation.count({ where: { usedAt: { not: null } } }),
      ]);
    return { users, spaces, posts, publishedPosts, invitationsPending, invitationsUsed };
  }

  // ---------- 私有辅助 ----------

  private async requireUser(id: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '用户不存在',
      });
    }
  }

  private async getUserItem(id: string): Promise<AdminUserListItemDto> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        username: true,
        displayName: true,
        createdAt: true,
        disabledAt: true,
        _count: { select: { spaces: true } },
      },
    });
    const postCount = (await this.countPostsByOwner([user.id])).get(user.id) ?? 0;
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      createdAt: user.createdAt.toISOString(),
      disabledAt: user.disabledAt?.toISOString() ?? null,
      spaceCount: user._count.spaces,
      postCount,
    };
  }

  /** 一次查询算出每个用户的文章数（spaces → posts 两级聚合） */
  private async countPostsByOwner(userIds: string[]): Promise<Map<string, number>> {
    if (userIds.length === 0) {
      return new Map();
    }
    const spaces = await this.prisma.space.findMany({
      where: { ownerId: { in: userIds } },
      select: { id: true, ownerId: true },
    });
    if (spaces.length === 0) {
      return new Map(userIds.map((userId) => [userId, 0]));
    }
    const counts = await this.prisma.post.groupBy({
      by: ['spaceId'],
      where: { spaceId: { in: spaces.map((space) => space.id) } },
      _count: { _all: true },
    });
    const postCountBySpace = new Map(counts.map((row) => [row.spaceId, row._count._all]));
    const totals = new Map<string, number>(userIds.map((userId) => [userId, 0]));
    for (const space of spaces) {
      totals.set(
        space.ownerId,
        (totals.get(space.ownerId) ?? 0) + (postCountBySpace.get(space.id) ?? 0),
      );
    }
    return totals;
  }
}

const INVITATION_SELECT = {
  id: true,
  expiresAt: true,
  createdAt: true,
  usedAt: true,
  revokedAt: true,
  usedBy: { select: { username: true } },
} as const;

type InvitationRecord = {
  id: string;
  expiresAt: Date;
  createdAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  usedBy: { username: string } | null;
};

function toInvitationDto(invitation: InvitationRecord): InvitationDto {
  return {
    id: invitation.id,
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
    usedAt: invitation.usedAt?.toISOString() ?? null,
    revokedAt: invitation.revokedAt?.toISOString() ?? null,
    ...(invitation.usedBy ? { usedByUsername: invitation.usedBy.username } : {}),
    status: invitationStatus(invitation),
  };
}

/** 状态优先级：已用 > 已撤销 > 已过期 > 待使用（与公开 info 接口的失效口径一致） */
function invitationStatus(invitation: InvitationRecord): InvitationStatus {
  if (invitation.usedAt) {
    return 'used';
  }
  if (invitation.revokedAt) {
    return 'revoked';
  }
  if (invitation.expiresAt.getTime() <= Date.now()) {
    return 'expired';
  }
  return 'pending';
}
