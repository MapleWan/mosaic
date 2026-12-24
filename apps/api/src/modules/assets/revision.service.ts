/**
 * 版本快照服务：资产内容变更的历史留痕、浏览与回滚。
 *
 * 版本语义（与 AssetRevision 模型对齐）：
 * - 快照恒写入 `version = asset.currentVersion`，随后把 currentVersion + 1；
 * - 并发安全：推进版本号用乐观锁（updateMany where currentVersion=旧值 increment 1），
 *   并发写只有一个能推进，另一方短路报错并由调用层重读最新版本重试一次；
 * - 因此 currentVersion 永远指向「下一个待写入的版本号」，
 *   当前内容本身处于 currentVersion 这个隐式版本，直到下次变更时才落快照；
 * - 附属文件整体快照进 filesSnapshot（Json 数组），回滚时用它原样恢复
 *   agent_asset_files（保留 assetId+path 唯一约束语义，同批重复 path 直接拒绝）。
 *
 * 与 AssetsService 的依赖方向：本服务只直查 Prisma，不反向依赖 AssetsService，
 * AssetsService 单向注入本服务，无循环。
 */

import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  ErrorCode,
  MAX_REVISION_HISTORY,
  type AssetDto,
  type AssetFileDto,
  type AssetRevisionDetailDto,
  type AssetRevisionDto,
  type ListRevisionsQuery,
  type Paginated,
  type ReplaceFilesInput,
} from '@maple/shared';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { containsSecret } from './secret-detector.js';
import {
  ASSET_FILE_SELECT,
  ASSET_WITH_FILES_SELECT,
  toAssetWithFilesDto,
} from './assets.mapper.js';

/** 快照触发来源（与 AssetRevision.changedBy 对齐） */
export type RevisionChangedBy = 'web' | 'cli' | 'system';

/**
 * 快照版本乐观锁冲突（内部信号错误）：
 * snapshotInTx 推进 currentVersion 失败时抛出，由 withSnapshotRetry 捕获后重试一次；
 * 重试仍冲突则转为用户可读的 409（不把内部信号直接透出）。
 */
export class SnapshotVersionConflictError extends Error {
  constructor() {
    super('asset snapshot version conflict');
    this.name = 'SnapshotVersionConflictError';
  }
}

/** filesSnapshot（Json）的安全解析：结构不符或解析失败一律回退空数组 */
const FILES_SNAPSHOT_SCHEMA = z.array(
  z.object({
    path: z.string(),
    content: z.string(),
    isExecutable: z.boolean(),
  }),
);

function parseFilesSnapshot(value: unknown): AssetFileDto[] {
  const result = FILES_SNAPSHOT_SCHEMA.safeParse(value);
  return result.success ? result.data : [];
}

/** 记忆向量列的目标 scope / 来源类型（与 knowledge-index 同一口径） */
const SOURCE_MEMORY = 'memory';

@Injectable()
export class RevisionService {
  private readonly logger = new Logger(RevisionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgeIndex: KnowledgeIndexService,
  ) {}

  /**
   * 创建版本快照：读取资产当前字段 + 全量附属文件，写入 asset_revisions
   * （version = currentVersion），随后 currentVersion + 1。
   * 事务保证「写快照 + 推进版本号 + 裁剪旧快照」原子完成。返回写入的版本号。
   */
  async createSnapshot(
    assetId: string,
    changedBy: RevisionChangedBy,
    changeNote?: string,
  ): Promise<number> {
    return this.withSnapshotRetry(() =>
      this.prisma.$transaction((tx) => this.snapshotInTx(tx, assetId, changedBy, changeNote)),
    );
  }

  /** 版本历史分页：version DESC；轻量字段，不含 content / filesSnapshot */
  async listRevisions(
    userId: string,
    assetId: string,
    query: ListRevisionsQuery,
  ): Promise<Paginated<AssetRevisionDto>> {
    await this.requireOwnAsset(userId, assetId);

    const { page, pageSize } = query;
    const where: Prisma.AssetRevisionWhereInput = { assetId };

    const [total, records] = await Promise.all([
      this.prisma.assetRevision.count({ where }),
      this.prisma.assetRevision.findMany({
        where,
        orderBy: { version: 'desc' },
        select: {
          id: true,
          version: true,
          title: true,
          changeNote: true,
          changedBy: true,
          createdAt: true,
        },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: records.map((record) => ({
        id: record.id,
        version: record.version,
        title: record.title,
        changeNote: record.changeNote,
        changedBy: record.changedBy,
        createdAt: record.createdAt.toISOString(),
      })),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /** 版本详情：完整内容 + 文件快照（Json 安全解析，结构不符回退空数组） */
  async getRevision(userId: string, assetId: string, version: number): Promise<AssetRevisionDetailDto> {
    await this.requireOwnAsset(userId, assetId);

    const record = await this.prisma.assetRevision.findUnique({
      where: { assetId_version: { assetId, version } },
    });
    if (!record) {
      throw this.notFound('版本不存在');
    }

    return {
      id: record.id,
      version: record.version,
      title: record.title,
      changeNote: record.changeNote,
      changedBy: record.changedBy,
      content: record.content,
      tags: record.tags,
      category: record.category,
      scope: record.scope,
      filesSnapshot: parseFilesSnapshot(record.filesSnapshot),
      createdAt: record.createdAt.toISOString(),
    };
  }

  /**
   * 回滚到指定版本：
   * 1. 校验归属并读取目标版本（不存在 404）；
   * 2. 事务内先为当前状态写快照（保留回滚前状态可撤销）；
   * 3. 用目标版本字段覆盖 asset（title/content/tags/category/scope；
   *    历史版本本就在 MAX_ASSET_CONTENT_LENGTH 限内，直接信任不再截断）；
   * 4. 用目标版本 filesSnapshot 覆盖 agent_asset_files（删旧插新，
   *    保留 assetId+path 唯一约束语义）；
   * 5. type=memory 时触发向量重索引（fire-and-forget，失败不阻断）。
   */
  async rollback(
    userId: string,
    assetId: string,
    version: number,
    changedBy: RevisionChangedBy,
    changeNote?: string,
  ): Promise<AssetDto> {
    await this.requireOwnAsset(userId, assetId);

    const target = await this.prisma.assetRevision.findUnique({
      where: { assetId_version: { assetId, version } },
    });
    if (!target) {
      throw this.notFound('目标版本不存在');
    }
    const targetFiles = parseFilesSnapshot(target.filesSnapshot);

    const record = await this.withSnapshotRetry(() =>
      this.prisma.$transaction(async (tx) => {
        // 回滚前自动快照：当前状态落一个版本，回滚本身始终可撤销
        await this.snapshotInTx(tx, assetId, changedBy, changeNote ?? '回滚前自动快照');

        // 用目标版本的内容字段覆盖资产
        await tx.agentAsset.update({
          where: { id: assetId },
          data: {
            title: target.title,
            content: target.content,
            tags: target.tags,
            category: target.category,
            scope: target.scope,
          },
        });

        // 用目标版本的文件快照覆盖附属文件（删旧插新）
        await tx.agentAssetFile.deleteMany({ where: { assetId } });
        if (targetFiles.length > 0) {
          await tx.agentAssetFile.createMany({
            data: targetFiles.map((file) => ({
              assetId,
              path: file.path,
              content: file.content,
              isExecutable: file.isExecutable,
            })),
          });
        }

        const final = await tx.agentAsset.findFirst({
          where: { id: assetId },
          select: ASSET_WITH_FILES_SELECT,
        });
        if (!final) {
          throw this.notFound('资产不存在');
        }
        return final;
      }),
    );

    if (record.type === 'memory') {
      this.scheduleMemoryReindex(record.id);
    }

    return toAssetWithFilesDto(record);
  }

  /**
   * 批量替换附属文件（整体替换语义）：事务内删除该资产全部文件再插入新集合，
   * 替换后创建快照（新文件状态落版本记录）。返回更新后的资产（含文件）。
   */
  async replaceFiles(
    userId: string,
    assetId: string,
    input: ReplaceFilesInput,
    changedBy: RevisionChangedBy,
  ): Promise<AssetDto> {
    await this.requireOwnAsset(userId, assetId);

    // (assetId, path) 唯一约束：同批次重复 path 让事务在插入时爆掉，提前给 400
    const paths = input.files.map((file) => file.path);
    if (new Set(paths).size !== paths.length) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '文件路径重复，同一资产内 path 必须唯一',
      });
    }

    // 密钥检测：附属文件会被 CLI sync 渲染到本机磁盘，逐文件把关（整批拒绝并指明 path）
    for (const file of input.files) {
      const secret = containsSecret(file.content);
      if (secret.detected) {
        throw new BadRequestException({
          statusCode: 400,
          code: ErrorCode.ASSET_SECRET_DETECTED,
          message: `检测到附属文件 ${file.path} 可能包含密钥或凭据，已拒绝保存。请移除敏感信息后重试。`,
          details: { patterns: secret.patterns },
        });
      }
    }

    const record = await this.withSnapshotRetry(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.agentAssetFile.deleteMany({ where: { assetId } });
        if (input.files.length > 0) {
          await tx.agentAssetFile.createMany({
            data: input.files.map((file) => ({
              assetId,
              path: file.path,
              content: file.content,
              isExecutable: file.isExecutable,
            })),
          });
        }

        // 整体替换 = 内容变更：替换后的状态落快照并推进版本号
        await this.snapshotInTx(tx, assetId, changedBy, '更新附属文件');

        const final = await tx.agentAsset.findFirst({
          where: { id: assetId },
          select: ASSET_WITH_FILES_SELECT,
        });
        if (!final) {
          throw this.notFound('资产不存在');
        }
        return final;
      }),
    );

    return toAssetWithFilesDto(record);
  }

  /** 裁剪旧快照：只保留最新 MAX_REVISION_HISTORY 条（按 version ASC 删更旧的） */
  async pruneOld(assetId: string): Promise<void> {
    await this.prisma.$transaction((tx) => this.pruneInTx(tx, assetId));
  }

  /* ------------------------------ 内部工具 ------------------------------ */

  /**
   * 事务内创建快照 + 推进版本号 + 裁剪旧快照。
   * 由调用方包在事务里（createSnapshot / rollback / replaceFiles），
   * 不做独立事务，保证多步写库原子性。
   */
  private async snapshotInTx(
    tx: Prisma.TransactionClient,
    assetId: string,
    changedBy: RevisionChangedBy,
    changeNote?: string,
  ): Promise<number> {
    const asset = await tx.agentAsset.findUnique({
      where: { id: assetId },
      select: {
        id: true,
        currentVersion: true,
        title: true,
        content: true,
        tags: true,
        category: true,
        scope: true,
      },
    });
    if (!asset) {
      throw this.notFound('资产不存在');
    }

    const files = await tx.agentAssetFile.findMany({
      where: { assetId },
      select: ASSET_FILE_SELECT,
      orderBy: { path: 'asc' },
    });

    // 乐观锁推进版本号：并发写时只有一个事务能把 currentVersion 从 v 推到 v+1。
    // 推进失败（count === 0）说明另一端已抢先写入，在此短路不再写 revision，
    // 避免后提交者撞 (asset_id, version) 唯一索引、拿到误导性的「资源已存在」409。
    // 失败方由 withSnapshotRetry 重读最新 currentVersion 重试。
    const advanced = await tx.agentAsset.updateMany({
      where: { id: assetId, currentVersion: asset.currentVersion },
      data: { currentVersion: { increment: 1 } },
    });
    if (advanced.count === 0) {
      throw new SnapshotVersionConflictError();
    }

    await tx.assetRevision.create({
      data: {
        assetId,
        version: asset.currentVersion,
        title: asset.title,
        content: asset.content,
        tags: asset.tags,
        category: asset.category,
        scope: asset.scope,
        filesSnapshot: files,
        changeNote: changeNote ?? null,
        changedBy,
      },
    });

    await this.pruneInTx(tx, assetId);

    return asset.currentVersion;
  }

  /**
   * 快照冲突的有界重试：捕获 SnapshotVersionConflictError 后重走一次（fn 内事务
   * 重新执行即自然重读最新 currentVersion）；仍冲突则抛用户可读的 409。
   * 调用点：createSnapshot（assets.service 的 create / update 共用）与
   * rollback / replaceFiles 的整体事务。
   */
  private async withSnapshotRetry<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof SnapshotVersionConflictError)) {
        throw error;
      }
    }

    try {
      return await fn();
    } catch (error) {
      if (error instanceof SnapshotVersionConflictError) {
        throw this.revisionConflict();
      }
      throw error;
    }
  }

  /** 重试仍冲突时的用户可读 409：AllExceptionsFilter 保留 body.message 与显式 code，文案可透出 */
  private revisionConflict(): ConflictException {
    return new ConflictException({
      statusCode: 409,
      code: ErrorCode.CONFLICT,
      message: '资产正在被其他端修改，请稍后重试',
    });
  }

  /** 保留最新 MAX_REVISION_HISTORY 条，删除更旧的（cutoff = 第 101 新的 version） */
  private async pruneInTx(tx: Prisma.TransactionClient, assetId: string): Promise<void> {
    const stale = await tx.assetRevision.findMany({
      where: { assetId },
      orderBy: { version: 'desc' },
      skip: MAX_REVISION_HISTORY,
      select: { version: true },
    });
    if (stale.length === 0) {
      return;
    }

    const cutoff = Math.min(...stale.map((record) => record.version));
    await tx.assetRevision.deleteMany({
      where: { assetId, version: { lte: cutoff } },
    });
  }

  /** 记忆回滚后内容变了，重触发向量索引（fire-and-forget，失败不阻断） */
  private scheduleMemoryReindex(assetId: string): void {
    try {
      this.knowledgeIndex.schedule(SOURCE_MEMORY, assetId);
    } catch (error) {
      this.logger.warn(
        `回滚后记忆重索引触发失败（忽略）：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** 归属断言：非本人资产一律 404（不泄露存在性，对齐 AssetsService 口径） */
  private async requireOwnAsset(userId: string, assetId: string): Promise<void> {
    const asset = await this.prisma.agentAsset.findFirst({
      where: { id: assetId, userId },
      select: { id: true },
    });
    if (!asset) {
      throw this.notFound('资产不存在');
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
