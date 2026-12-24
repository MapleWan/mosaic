import { Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import {
  ErrorCode,
  PAT_PREFIX,
  type CreatePatInput,
  type CreatePatResponse,
  type PatDto,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { hashSessionToken } from '../../common/auth/session-token.js';
import { PAT_SELECT, toPatDto } from './assets.mapper.js';

/** 已吊销超过此天数的 PAT 不再出现在列表中 */
const REVOKED_RETENTION_DAYS = 30;

/**
 * Personal Access Token 管理：创建 / 列表 / 吊销 / 验证。
 *
 * - token 格式：`msc_` + 32 字节 base64url（约 43 字符）；
 * - 存储：SHA-256 哈希，明文仅创建时返回一次；
 * - 列表排除已吊销超过 30 天的记录（减少噪音）。
 */
@Injectable()
export class PatService {
  constructor(private readonly prisma: PrismaService) {}

  /** 创建 PAT：返回明文 token（仅此一次）+ DTO */
  async create(userId: string, input: CreatePatInput): Promise<CreatePatResponse> {
    const rawToken = PAT_PREFIX + randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(rawToken);
    const tokenHint = rawToken.slice(-8);

    const expiresAt = input.expiresInDays
      ? new Date(Date.now() + input.expiresInDays * 86_400_000)
      : null;

    const record = await this.prisma.personalAccessToken.create({
      data: {
        userId,
        name: input.name,
        tokenHash,
        tokenHint,
        expiresAt,
      },
      select: PAT_SELECT,
    });

    return {
      token: rawToken,
      pat: toPatDto(record),
    };
  }

  /** 列表：排除已吊销超过 30 天的记录 */
  async list(userId: string): Promise<PatDto[]> {
    const cutoff = new Date(Date.now() - REVOKED_RETENTION_DAYS * 86_400_000);
    const rows = await this.prisma.personalAccessToken.findMany({
      where: {
        userId,
        OR: [
          { revokedAt: null },
          { revokedAt: { gte: cutoff } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: PAT_SELECT,
    });
    return rows.map(toPatDto);
  }

  /** 吊销 PAT */
  async revoke(userId: string, tokenId: string): Promise<void> {
    const result = await this.prisma.personalAccessToken.updateMany({
      where: { id: tokenId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 0) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '令牌不存在或已被吊销',
      });
    }
  }

  /** 验证 token 有效性（CLI login 用） */
  async verify(token: string): Promise<{ valid: boolean; userId?: string }> {
    const tokenHash = hashSessionToken(token);
    const pat = await this.prisma.personalAccessToken.findUnique({
      where: { tokenHash },
      select: { userId: true, revokedAt: true, expiresAt: true },
    });

    if (!pat) return { valid: false };
    if (pat.revokedAt) return { valid: false };
    if (pat.expiresAt && pat.expiresAt <= new Date()) return { valid: false };

    return { valid: true, userId: pat.userId };
  }
}
