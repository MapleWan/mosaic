import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { generateSessionToken, hashSessionToken } from '../auth/session-token.js';
import {
  SESSION_RENEW_THRESHOLD_MS,
  SESSION_TTL_MS,
} from '../auth/auth.constants.js';
import type { SessionMeta } from '../auth/session.service.js';

export interface CreatedAdminSession {
  sessionId: string;
  token: string;
  expiresAt: Date;
}

export interface ResolvedAdminSession {
  sessionId: string;
  adminId: string;
  admin: { id: string; username: string };
  renewed: boolean;
}

/**
 * 管理员会话读写：与站点 SessionService 同一套 token SHA-256 + 滑动续期方案，
 * 但落在独立的 admin_sessions 表，两套登录态互不干扰。
 */
@Injectable()
export class AdminSessionService {
  constructor(private readonly prisma: PrismaService) {}

  async create(adminId: string, meta: SessionMeta = {}): Promise<CreatedAdminSession> {
    await this.prisma.adminSession.deleteMany({
      where: { adminId, expiresAt: { lte: new Date() } },
    });

    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const session = await this.prisma.adminSession.create({
      data: {
        adminId,
        tokenHash: hashSessionToken(token),
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 512),
        ip: meta.ip?.slice(0, 64),
      },
      select: { id: true },
    });

    return { sessionId: session.id, token, expiresAt };
  }

  /** 解析会话；无效或过期返回 null，并删除过期行 */
  async resolve(token: string): Promise<ResolvedAdminSession | null> {
    const session = await this.prisma.adminSession.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: {
        id: true,
        adminId: true,
        expiresAt: true,
        admin: { select: { id: true, username: true } },
      },
    });

    if (!session) {
      return null;
    }

    const now = Date.now();
    if (session.expiresAt.getTime() <= now) {
      await this.prisma.adminSession.deleteMany({ where: { id: session.id } });
      return null;
    }

    let renewed = false;
    if (session.expiresAt.getTime() - now < SESSION_RENEW_THRESHOLD_MS) {
      renewed = true;
      await this.prisma.adminSession.update({
        where: { id: session.id },
        data: { expiresAt: new Date(now + SESSION_TTL_MS), lastSeenAt: new Date(now) },
      });
    }

    return {
      sessionId: session.id,
      adminId: session.adminId,
      admin: session.admin,
      renewed,
    };
  }

  async revokeByToken(token: string): Promise<void> {
    await this.prisma.adminSession.deleteMany({
      where: { tokenHash: hashSessionToken(token) },
    });
  }

  /** 改密后调用：保留当前会话，撤销其它所有会话 */
  async revokeOtherSessions(adminId: string, keepSessionId: string): Promise<void> {
    await this.prisma.adminSession.deleteMany({
      where: { adminId, id: { not: keepSessionId } },
    });
  }
}
