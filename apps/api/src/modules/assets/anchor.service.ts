import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ErrorCode,
  type CreateProjectAnchorInput,
  type MergeAnchorsInput,
  type ProjectAnchorDto,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { ANCHOR_SELECT, toAnchorDto } from './assets.mapper.js';

/**
 * 项目锚点管理：fingerprint 每用户唯一（(userId, fingerprint) 复合唯一），支持合并去重。
 *
 * fingerprint 是 git remote 归一化后的 SHA-256，同一用户下同一仓库只有一个锚点；
 * 多个用户可以各自持有同一公开仓库的锚点（互不可见）。
 * 用户可以改名，也可以把重复锚点合并（资产转移到目标锚点后删除源锚点）。
 */
@Injectable()
export class AnchorService {
  constructor(private readonly prisma: PrismaService) {}

  /** 列表：当前用户的所有锚点 */
  async list(userId: string): Promise<ProjectAnchorDto[]> {
    const rows = await this.prisma.projectAnchor.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      select: ANCHOR_SELECT,
    });
    return rows.map(toAnchorDto);
  }

  /** 按 fingerprint 查找当前用户的锚点 ID（CLI sync 用） */
  async resolveByFingerprint(userId: string, fingerprint: string): Promise<string | null> {
    const anchor = await this.prisma.projectAnchor.findFirst({
      where: { userId, fingerprint },
      select: { id: true },
    });
    return anchor?.id ?? null;
  }

  /** 创建或匹配：(userId, fingerprint) 复合唯一，当前用户已存在同 fingerprint 则返回现有的 */
  async findOrCreate(userId: string, input: CreateProjectAnchorInput): Promise<ProjectAnchorDto> {
    // 先尝试匹配当前用户的已有锚点（锚点按用户隔离，不跨用户共享）
    const existing = await this.prisma.projectAnchor.findFirst({
      where: { userId, fingerprint: input.fingerprint },
      select: ANCHOR_SELECT,
    });
    if (existing) {
      return toAnchorDto(existing);
    }

    try {
      const created = await this.prisma.projectAnchor.create({
        data: {
          userId,
          fingerprint: input.fingerprint,
          displayName: input.displayName,
          remoteUrl: input.remoteUrl ?? null,
        },
        select: ANCHOR_SELECT,
      });
      return toAnchorDto(created);
    } catch (error) {
      // 并发竞态：两个请求同时为同一用户创建同 fingerprint 锚点，
      // 后提交者撞 (user_id, fingerprint) 复合唯一索引（P2002）→ 回读返回既有记录
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.prisma.projectAnchor.findFirst({
          where: { userId, fingerprint: input.fingerprint },
          select: ANCHOR_SELECT,
        });
        if (raced) {
          return toAnchorDto(raced);
        }
      }
      throw error;
    }
  }

  /** 改名 */
  async rename(userId: string, anchorId: string, displayName: string): Promise<ProjectAnchorDto> {
    await this.requireOwn(userId, anchorId);
    const updated = await this.prisma.projectAnchor.update({
      where: { id: anchorId },
      data: { displayName },
      select: ANCHOR_SELECT,
    });
    return toAnchorDto(updated);
  }

  /** 合并：将 sourceIds 的资产转移到 targetId，然后删除 source 锚点 */
  async merge(userId: string, input: MergeAnchorsInput): Promise<void> {
    const { targetId, sourceIds } = input;

    // 验证目标锚点归属
    await this.requireOwn(userId, targetId);

    // 验证所有源锚点归属
    const sources = await this.prisma.projectAnchor.findMany({
      where: { id: { in: sourceIds }, userId },
      select: { id: true },
    });
    if (sources.length !== sourceIds.length) {
      throw this.notFound('部分源锚点不存在');
    }

    // 不能合并自身
    if (sourceIds.includes(targetId)) {
      throw this.notFound('目标锚点不能在源列表中');
    }

    // 转移资产
    await this.prisma.agentAsset.updateMany({
      where: { projectAnchorId: { in: sourceIds }, userId },
      data: { projectAnchorId: targetId },
    });

    // 删除源锚点
    await this.prisma.projectAnchor.deleteMany({
      where: { id: { in: sourceIds }, userId },
    });
  }

  /* ------------------------------ 内部工具 ------------------------------ */

  private async requireOwn(userId: string, anchorId: string): Promise<void> {
    const anchor = await this.prisma.projectAnchor.findFirst({
      where: { id: anchorId, userId },
      select: { id: true },
    });
    if (!anchor) {
      throw this.notFound('项目锚点不存在');
    }
  }

  private notFound(message: string): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message,
    });
  }
}
