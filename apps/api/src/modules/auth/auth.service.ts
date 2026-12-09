import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { hash as hashPassword, verify as verifyPassword } from '@node-rs/argon2';
import {
  ErrorCode,
  type ChangePasswordInput,
  type LoginInput,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { authenticatedViewer } from '../../common/auth/viewer.js';
import { SessionService, type SessionMeta } from '../../common/auth/session.service.js';

export interface LoginResult {
  viewer: Viewer;
  token: string;
  expiresAt: Date;
}

/**
 * 用户名不存在时的等成本 dummy hash（argon2id，参数与真实哈希一致）。
 * 目的是让“用户不存在”也走一遍完整校验，避免响应时间存在账号枚举侧信道。
 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$+Qz7GohkvUZyCnZJyObR2g$+EyvbKU46KBNKCxUb8I8q6iSEPLOMp0J/LcZfUwQ1qU';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * 站点用户登录：用户名 / 密码错误统一返回同一句 401 文案，
   * 不区分「用户不存在」与「密码错误」，避免账号枚举。
   * 密码正确但账号被禁用时单独提示（此时不存在枚举风险）。
   */
  async login(input: LoginInput, meta: SessionMeta): Promise<LoginResult> {
    const user = await this.prisma.user.findUnique({
      where: { username: input.username },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarImageId: true,
        defaultSpaceId: true,
        passwordHash: true,
        disabledAt: true,
        mustChangePassword: true,
      },
    });

    const passwordMatches = await verifyPassword(
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
      input.password,
    ).catch(() => false);

    if (!user || !passwordMatches) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '用户名或密码错误',
      });
    }

    if (user.disabledAt) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.FORBIDDEN,
        message: '账号已被禁用，请联系管理员',
      });
    }

    const session = await this.sessions.create(user.id, meta);

    return {
      viewer: authenticatedViewer(user),
      token: session.token,
      expiresAt: session.expiresAt,
    };
  }

  async logout(token: string | undefined): Promise<void> {
    if (token) {
      await this.sessions.revokeByToken(token);
    }
  }

  /** 改密：校验当前密码 → 重新哈希 → 撤销其它所有会话 */
  async changePassword(
    userId: string,
    currentSessionId: string | undefined,
    input: ChangePasswordInput,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '会话已失效，请重新登录',
      });
    }

    const currentMatches = await verifyPassword(user.passwordHash, input.currentPassword).catch(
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

    await this.prisma.user.update({
      where: { id: user.id },
      // 改完密码即解除「必须改密」状态（管理员重置后置的标记）
      data: { passwordHash, mustChangePassword: false },
    });

    if (currentSessionId) {
      await this.sessions.revokeOtherSessions(user.id, currentSessionId);
    }
  }
}
