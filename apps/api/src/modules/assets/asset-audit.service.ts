import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';

/**
 * 资产操作审计：fire-and-forget，写入失败不阻断业务。
 * 记录 PAT 调用与策展操作，便于用户回溯「谁/什么时候做了什么」。
 */
@Injectable()
export class AssetAuditService {
  private readonly logger = new Logger(AssetAuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 记录一条审计日志（异步，不阻塞调用方） */
  log(userId: string, tokenId: string | null, action: string, result: string): void {
    this.prisma.assetAuditLog
      .create({
        data: { userId, tokenId, action, result },
      })
      .catch((err) => {
        this.logger.error(`审计记录写入失败：${String(err)}`);
      });
  }
}
