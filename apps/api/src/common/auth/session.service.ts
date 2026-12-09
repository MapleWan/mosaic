import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { SESSION_RENEW_THRESHOLD_MS, SESSION_TTL_MS } from './auth.constants.js';
import { generateSessionToken, hashSessionToken } from './session-token.js';

export interface SessionMeta {
  userAgent?: string;
  ip?: string;
}

export interface CreatedSession {
  sessionId: string;
  token: string;
  expiresAt: Date;
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  expiresAt: Date;
  user: { id: string; username: string; displayName: string; avatarImageId: string | null; defaultSpaceId: string | null };
  /** 本次解析是否触发了滑动续期（调用方需要重发 Cookie，否则浏览器仍按旧期限过期） */
  renewed: boolean;
}

/**
 * 会话读写集中在这里：
 * - 明文 token 只出现在 Cookie，库内仅 SHA-256
 * - 剩余不足 25 天时滑动续期到 30 天，其余请求不写库
 */
@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, meta: SessionMeta = {}): Promise<CreatedSession> {
    // 顺手清理该用户已过期的会话，避免表无限增长
    await this.prisma.session.deleteMany({
      where: { userId, expiresAt: { lte: new Date() } },
    });

    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const session = await this.prisma.session.create({
      data: {
        userId,
        tokenHash: hashSessionToken(token),
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 512),
        ip: meta.ip?.slice(0, 64),
      },
      select: { id: true },
    });

    return { sessionId: session.id, token, expiresAt };
  }

  /** 解析会话；无效、过期或用户已被禁用返回 null，并删除失效会话 */
  async resolve(token: string): Promise<ResolvedSession | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        user: { select: { id: true, username: true, displayName: true, avatarImageId: true, defaultSpaceId: true, disabledAt: true, mustChangePassword: true } },
      },
    });

    if (!session) {
      return null;
    }

    // 后台禁用用户后，其所有在期会话立即失效
    if (session.user.disabledAt) {
      await this.prisma.session.deleteMany({ where: { userId: session.userId } });
      return null;
    }

    const now = Date.now();
    if (session.expiresAt.getTime() <= now) {
      await this.prisma.session.deleteMany({ where: { id: session.id } });
      return null;
    }

    let expiresAt = session.expiresAt;
    let renewed = false;
    if (session.expiresAt.getTime() - now < SESSION_RENEW_THRESHOLD_MS) {
      expiresAt = new Date(now + SESSION_TTL_MS);
      renewed = true;
      await this.prisma.session.update({
        where: { id: session.id },
        data: { expiresAt, lastSeenAt: new Date(now) },
      });
    }

    return {
      sessionId: session.id,
      userId: session.userId,
      expiresAt,
      user: session.user,
      renewed,
    };
  }

  async revokeByToken(token: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { tokenHash: hashSessionToken(token) },
    });
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
  }

  /** 改密后调用：保留当前会话，撤销其它所有会话 */
  async revokeOtherSessions(userId: string, keepSessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { userId, id: { not: keepSessionId } },
    });
  }
}
