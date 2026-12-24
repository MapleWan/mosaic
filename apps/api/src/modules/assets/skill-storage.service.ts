/**
 * 技能对象存储服务：把技能的 SKILL.md 与附属文件正文统一存到私有 S3 bucket。
 *
 * 存储与一致性模型：
 * - key 前缀 skills/{assetId}/ 下按用途分目录，每次写入生成新 UUID 目录、永不原地覆盖：
 *     head-{uuid}/SKILL.md 与 head-{uuid}/{path}      当前生效文件树（指针记入 agent_assets / agent_asset_files）
 *     revisions/v{version}-{uuid}/...                某条 AssetRevision 的独立快照副本（与其他版本/当前态绝不共享 key）
 * - 因为 key 绝不共享，删除旧 head、prune 历史快照、删除技能时直接按记录的 key 或前缀删，不会误伤其他版本；
 * - 写入顺序：先上传 S3，再提交 DB 事务；DB 失败时补偿删除本次已上传的 key；
 *   旧 head / 被裁剪快照的 S3 删除一律放在 DB 事务提交之后执行；
 * - 兼容存量数据：mainObjectKey / objectKey 为空字符串时回退读取 DB content 列，启动后后台迁移自动回填并清空附件正文。
 */

import { randomUUID } from 'node:crypto';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ErrorCode, type AssetDto, type AssetFileDto, type AssetType } from '@maple/shared';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { S3Service, isNotFoundError } from '../images/s3.service.js';
import { toAssetWithFilesDto, type AssetWithFilesRecord } from './assets.mapper.js';

export const SKILL_MAIN_FILE_NAME = 'SKILL.md';
export const SKILL_S3_ROOT = 'skills';
/** 单次对象上传/删除/读取的并发上限（避免 sync 多技能时打爆 S3 连接） */
const IO_CONCURRENCY = 10;
/** 存量迁移单批处理条数 */
const MIGRATE_BATCH_SIZE = 20;

/** 通用有界并发映射（保持返回顺序与输入一致） */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (nextIndex < items.length) {
        const current = nextIndex;
        nextIndex += 1;
        results[current] = await fn(items[current] as T, current);
      }
    }),
  );
  return results;
}

/** 快照 JSON 单项：新格式带 objectKey（无正文），兼容旧格式带 content（无 objectKey） */
const STORED_SNAPSHOT_ITEM_SCHEMA = z.object({
  path: z.string(),
  content: z.string().optional(),
  objectKey: z.string().optional(),
  isExecutable: z.boolean(),
});

export type StoredSnapshotItem = z.infer<typeof STORED_SNAPSHOT_ITEM_SCHEMA>;

/** 解析 asset_revisions.files_snapshot；结构不符返回空数组（与历史行为一致） */
export function parseStoredSnapshot(value: unknown): StoredSnapshotItem[] {
  const parsed = z.array(STORED_SNAPSHOT_ITEM_SCHEMA).safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** 写入 S3 的附属文件输入（含正文） */
export interface SkillFileContentInput {
  path: string;
  content: string;
  isExecutable: boolean;
}

/** DB 文件行（读取时用于还原正文） */
export interface FileRowForRead {
  path: string;
  content: string;
  isExecutable: boolean;
  objectKey?: string | null;
}

export interface HeadWriteResult {
  mainObjectKey: string;
  files: Array<{ path: string; objectKey: string; isExecutable: boolean }>;
  /** 本次上传的全部 objectKey（供 DB 失败时补偿删除） */
  keys: string[];
}

export interface PrunableSnapshotRow {
  mainObjectKey: string;
  filesSnapshot: unknown;
}

@Injectable()
export class SkillStorageService {
  private readonly logger = new Logger(SkillStorageService.name);
  private migrating = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
  ) {}

  /** 写入当前生效的完整技能目录树（SKILL.md + 附属文件）到全新 head 目录 */
  async writeHeadTree(
    assetId: string,
    mainContent: string,
    files: readonly SkillFileContentInput[],
  ): Promise<HeadWriteResult> {
    const dir = `${SKILL_S3_ROOT}/${assetId}/head-${randomUUID()}`;
    const uploaded: string[] = [];
    try {
      const mainObjectKey = `${dir}/${SKILL_MAIN_FILE_NAME}`;
      await this.putText(mainObjectKey, mainContent, 'text/markdown; charset=utf-8');
      uploaded.push(mainObjectKey);

      const filePointers = await mapWithConcurrency(files, IO_CONCURRENCY, async (file) => {
        const objectKey = `${dir}/${file.path}`;
        await this.putText(objectKey, file.content, 'text/plain; charset=utf-8');
        uploaded.push(objectKey);
        return { path: file.path, objectKey, isExecutable: file.isExecutable };
      });

      return { mainObjectKey, files: filePointers, keys: [...uploaded] };
    } catch (error) {
      await this.deleteKeysBestEffort(uploaded);
      throw error;
    }
  }

  /** 仅更新主文件（SKILL.md）时写入新的 head 目录，返回新主文件 key（附属文件指针不变） */
  async writeHeadMain(assetId: string, mainContent: string): Promise<{ mainObjectKey: string; keys: string[] }> {
    const mainObjectKey = `${SKILL_S3_ROOT}/${assetId}/head-${randomUUID()}/${SKILL_MAIN_FILE_NAME}`;
    try {
      await this.putText(mainObjectKey, mainContent, 'text/markdown; charset=utf-8');
    } catch (error) {
      await this.deleteKeysBestEffort([mainObjectKey]);
      throw error;
    }
    return { mainObjectKey, keys: [mainObjectKey] };
  }

  /** 为一条版本快照写入独立目录副本，返回 DB 快照字段所需指针 */
  async writeRevisionCopy(
    assetId: string,
    version: number,
    mainContent: string,
    files: readonly SkillFileContentInput[],
  ): Promise<HeadWriteResult> {
    const dir = `${SKILL_S3_ROOT}/${assetId}/revisions/v${version}-${randomUUID()}`;
    const uploaded: string[] = [];
    try {
      const mainObjectKey = `${dir}/${SKILL_MAIN_FILE_NAME}`;
      await this.putText(mainObjectKey, mainContent, 'text/markdown; charset=utf-8');
      uploaded.push(mainObjectKey);

      const filePointers = await mapWithConcurrency(files, IO_CONCURRENCY, async (file) => {
        const objectKey = `${dir}/${file.path}`;
        await this.putText(objectKey, file.content, 'text/plain; charset=utf-8');
        uploaded.push(objectKey);
        return { path: file.path, objectKey, isExecutable: file.isExecutable };
      });

      return { mainObjectKey, files: filePointers, keys: [...uploaded] };
    } catch (error) {
      await this.deleteKeysBestEffort(uploaded);
      throw error;
    }
  }

  /** 组装技能完整 AssetDto：SKILL.md 与附属文件正文均从 S3 读取（非 skill 原样走 mapper） */
  async hydrateAssetDto(record: AssetWithFilesRecord, anchorName?: string | null): Promise<AssetDto> {
    const base = toAssetWithFilesDto(record, anchorName);
    if (record.type !== 'skill') return base;
    const [content, files] = await Promise.all([
      this.readMainText(record),
      this.readFilesText(record.files),
    ]);
    return { ...base, content, files };
  }

  /** 读取技能主文件正文：有 mainObjectKey 走 S3，否则回退 DB content（存量兜底） */
  async readMainText(record: {
    type: AssetType;
    content: string;
    mainObjectKey?: string | null;
  }): Promise<string> {
    if (record.type !== 'skill' || !record.mainObjectKey) {
      return record.content;
    }
    return this.getText(record.mainObjectKey);
  }

  /** 批量还原附属文件正文（有 objectKey 读 S3，否则回退 DB content） */
  async readFilesText(rows: readonly FileRowForRead[]): Promise<AssetFileDto[]> {
    return mapWithConcurrency(rows, IO_CONCURRENCY, async (row) => ({
      path: row.path,
      content: row.objectKey ? await this.getText(row.objectKey) : row.content,
      isExecutable: row.isExecutable,
    }));
  }

  /** 还原一条历史版本快照的正文与附属文件（供版本详情 / 回滚使用） */
  async readRevisionContent(record: {
    content: string;
    mainObjectKey?: string | null;
    filesSnapshot: unknown;
  }): Promise<{ content: string; files: AssetFileDto[] }> {
    const entries = parseStoredSnapshot(record.filesSnapshot);
    const [content, files] = await Promise.all([
      record.mainObjectKey ? this.getText(record.mainObjectKey) : Promise.resolve(record.content),
      mapWithConcurrency(entries, IO_CONCURRENCY, async (item) => ({
        path: item.path,
        content: item.objectKey ? await this.getText(item.objectKey) : (item.content ?? ''),
        isExecutable: item.isExecutable,
      })),
    ]);
    return { content, files };
  }

  /** 删除一组已知 key（best-effort：单个失败只记日志，不阻断主流程） */
  async deleteKeysBestEffort(keys: readonly (string | null | undefined)[]): Promise<void> {
    const unique = [...new Set(keys.filter((key): key is string => Boolean(key)))];
    if (unique.length === 0) return;
    await mapWithConcurrency(unique, IO_CONCURRENCY, async (key) => {
      try {
        await this.s3.deleteObject(key);
      } catch (error) {
        this.logger.warn(
          `清理技能 S3 对象失败（key=${key}）：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });
  }

  /** 删除一组历史快照行对应的 S3 副本（mainObjectKey + filesSnapshot 中的 objectKey） */
  async deleteSnapshotObjects(rows: readonly PrunableSnapshotRow[]): Promise<void> {
    const keys: string[] = [];
    for (const row of rows) {
      if (row.mainObjectKey) keys.push(row.mainObjectKey);
      for (const item of parseStoredSnapshot(row.filesSnapshot)) {
        if (item.objectKey) keys.push(item.objectKey);
      }
    }
    await this.deleteKeysBestEffort(keys);
  }

  /** 删除技能在 S3 的全部对象（按 skills/{assetId}/ 前缀清理，best-effort） */
  async deleteAssetObjects(assetId: string): Promise<void> {
    try {
      await this.s3.deletePrefix(`${SKILL_S3_ROOT}/${assetId}/`);
    } catch (error) {
      this.logger.warn(
        `按前缀清理技能 S3 对象失败（assetId=${assetId}）：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * 存量迁移（幂等、后台异步、防重入）：
   * 1. mainObjectKey 为空的技能 → 把 DB content 与附属文件 content 上传到 S3 head，回填指针并清空附件正文；
   * 2. mainObjectKey 为空的技能历史快照 → 把快照 content / filesSnapshot 正文上传到 revisions 目录并改写为 key 指针。
   */
  async migrateLegacyToS3(): Promise<void> {
    if (this.migrating) return;
    if (!this.s3.getStatus().ready) {
      this.logger.warn('对象存储未就绪，跳过本次技能存量迁移（下次重启或新写入时会使用 S3）');
      return;
    }
    this.migrating = true;
    try {
      const headCount = await this.migrateLegacyHeads();
      const revisionCount = await this.migrateLegacyRevisions();
      if (headCount > 0 || revisionCount > 0) {
        this.logger.log(`技能存量迁移到对象存储完成：当前资产 ${headCount} 个，历史快照 ${revisionCount} 条`);
      }
    } catch (error) {
      this.logger.error(
        `技能存量迁移异常中止（不影响已有服务，可重启重试）：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.migrating = false;
    }
  }

  private async migrateLegacyHeads(): Promise<number> {
    let migrated = 0;
    const failedIds = new Set<string>();
    for (;;) {
      const batch = await this.prisma.agentAsset.findMany({
        where: {
          type: 'skill',
          mainObjectKey: '',
          ...(failedIds.size > 0 ? { id: { notIn: [...failedIds] } } : {}),
        },
        orderBy: { createdAt: 'asc' },
        take: MIGRATE_BATCH_SIZE,
        select: {
          id: true,
          content: true,
          files: {
            select: { id: true, path: true, content: true, isExecutable: true },
            orderBy: { path: 'asc' },
          },
        },
      });
      if (batch.length === 0) break;

      for (const item of batch) {
        let head: HeadWriteResult | null = null;
        try {
          head = await this.writeHeadTree(item.id, item.content, item.files);
          const current = head;
          const applied = await this.prisma.$transaction(async (tx) => {
            const updated = await tx.agentAsset.updateMany({
              where: { id: item.id, mainObjectKey: '' },
              data: { mainObjectKey: current.mainObjectKey },
            });
            if (updated.count === 0) return false;
            for (const [index, pointer] of current.files.entries()) {
              const fileRowId = item.files[index]?.id;
              if (!fileRowId) continue;
              await tx.agentAssetFile.updateMany({
                where: { id: fileRowId, objectKey: '' },
                data: { objectKey: pointer.objectKey, content: '' },
              });
            }
            return true;
          });
          if (applied) {
            migrated += 1;
          } else {
            await this.deleteKeysBestEffort(current.keys);
          }
        } catch (error) {
          if (head) await this.deleteKeysBestEffort(head.keys);
          failedIds.add(item.id);
          this.logger.warn(
            `存量技能主表迁移失败（assetId=${item.id}）：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
    return migrated;
  }

  private async migrateLegacyRevisions(): Promise<number> {
    let migrated = 0;
    const failedIds = new Set<string>();
    for (;;) {
      const batch = await this.prisma.assetRevision.findMany({
        where: {
          mainObjectKey: '',
          asset: { type: 'skill' },
          ...(failedIds.size > 0 ? { id: { notIn: [...failedIds] } } : {}),
        },
        orderBy: { createdAt: 'asc' },
        take: MIGRATE_BATCH_SIZE,
        select: { id: true, assetId: true, version: true, content: true, filesSnapshot: true },
      });
      if (batch.length === 0) break;

      for (const record of batch) {
        let copy: HeadWriteResult | null = null;
        try {
          const entries = parseStoredSnapshot(record.filesSnapshot);
          const resolvedFiles = await mapWithConcurrency(entries, IO_CONCURRENCY, async (entry) => ({
            path: entry.path,
            content: entry.objectKey ? await this.getText(entry.objectKey) : (entry.content ?? ''),
            isExecutable: entry.isExecutable,
          }));
          copy = await this.writeRevisionCopy(record.assetId, record.version, record.content, resolvedFiles);
          const current = copy;
          const updated = await this.prisma.assetRevision.updateMany({
            where: { id: record.id, mainObjectKey: '' },
            data: { mainObjectKey: current.mainObjectKey, filesSnapshot: current.files },
          });
          if (updated.count > 0) {
            migrated += 1;
          } else {
            await this.deleteKeysBestEffort(current.keys);
          }
        } catch (error) {
          if (copy) await this.deleteKeysBestEffort(copy.keys);
          failedIds.add(record.id);
          this.logger.warn(
            `存量技能快照迁移失败（revisionId=${record.id}）：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
    return migrated;
  }

  private async putText(key: string, text: string, contentType: string): Promise<void> {
    try {
      await this.s3.putObject(key, Buffer.from(text, 'utf8'), contentType);
    } catch (error) {
      this.logger.error(
        `技能文件写入对象存储失败（key=${key}）：${error instanceof Error ? error.message : String(error)}`,
      );
      throw this.storageUnavailable('技能文件写入对象存储失败，请稍后重试');
    }
  }

  private async getText(key: string): Promise<string> {
    try {
      return (await this.s3.getObjectBuffer(key)).toString('utf8');
    } catch (error) {
      this.logger.error(
        `技能文件读取对象存储失败（key=${key}）：${error instanceof Error ? error.message : String(error)}`,
      );
      const hint = isNotFoundError(error) ? '技能文件在对象存储中不存在' : '对象存储暂时不可用，请稍后重试';
      throw this.storageUnavailable(hint);
    }
  }

  private storageUnavailable(message: string): ServiceUnavailableException {
    return new ServiceUnavailableException({
      statusCode: 503,
      code: ErrorCode.INTERNAL_ERROR,
      message,
    });
  }
}
