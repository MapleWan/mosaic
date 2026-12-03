import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { hash as hashPassword, verify as verifyPassword } from '@node-rs/argon2';
import {
  ErrorCode,
  type AdminChangePasswordInput,
  type AdminLoginInput,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AdminSessionService } from '../../common/admin-auth/admin-session.service.js';
import type { SessionMeta } from '../../common/auth/session.service.js';
import { DUMMY_PASSWORD_HASH } from '../auth/auth.service.js';

export interface AdminLoginResult {
  admin: { id: string; username: string };
  token: string;
}

/**
 * 管理员认证：与站点 AuthService 同一套安全模式
 * （dummy hash 等成本校验、统一 401 文案、改密后撤销其它会话），
 * 但只读写 admin_users / admin_sessions，与站点用户完全隔离。
 */
@Injectable()
export class AdminAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: AdminSessionService,
  ) {}

  async login(input: AdminLoginInput, meta: SessionMeta): Promise<AdminLoginResult> {
    // 管理员用户名与 seed 一致按原值匹配（仅 trim），不像站点登录那样强制小写
    const username = input.username.trim();
    const admin = await this.prisma.adminUser.findUnique({
      where: { username },
      select: { id: true, username: true, passwordHash: true },
    });

    const passwordMatches = await verifyPassword(
      admin?.passwordHash ?? DUMMY_PASSWORD_HASH,
      input.password,
    ).catch(() => false);

    if (!admin || !passwordMatches) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '用户名或密码错误',
      });
    }

    const session = await this.sessions.create(admin.id, meta);
    return { admin: { id: admin.id, username: admin.username }, token: session.token };
  }

  async logout(token: string | undefined): Promise<void> {
    if (token) {
      await this.sessions.revokeByToken(token);
    }
  }

  /** 改密：校验当前密码 → 重新哈希 → 撤销除当前外的所有会话 */
  async changePassword(
    adminId: string,
    currentSessionId: string | undefined,
    input: AdminChangePasswordInput,
  ): Promise<void> {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
      select: { id: true, passwordHash: true },
    });
    if (!admin) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '会话已失效，请重新登录',
      });
    }

    const currentMatches = await verifyPassword(admin.passwordHash, input.currentPassword).catch(
      () => false,
    );
    if (!currentMatches) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '当前密码不正确',
        details: { fieldErrors: { currentPassword: ['当前密码不正确'] }, formErrors: [] },
      });
    }

    const passwordHash = await hashPassword(input.newPassword, {
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    await this.prisma.adminUser.update({ where: { id: admin.id }, data: { passwordHash } });

    if (currentSessionId) {
      await this.sessions.revokeOtherSessions(admin.id, currentSessionId);
    }
  }
}
