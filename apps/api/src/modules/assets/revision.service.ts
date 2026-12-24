/**
 * 版本快照服务：资产内容变更的历史留痕、浏览与回滚。
 *
 * 版本语义（与 AssetRevision 模型对齐）：
 * - currentVersion 表示「当前内容自身的版本号」：创建后为 1 并落 v1 初始快照，每次内容变更推进到 v2、v3…；
 * - 每条快照记录的是「该版本提交后的完整状态」（version = currentVersion），因此当前内容必有对应的
 *   version = currentVersion 快照；回滚本身也生成一个新版本（内容取目标版本），回滚前状态保留在原版本快照里；
 * - 并发安全：推进版本号用乐观锁（updateMany where currentVersion=旧值 increment 1），
 *   并发写只有一个能推进，另一方短路报错并由调用层重读最新版本重试一次；
 * - 版本快照存于 S3 独立目录（skill 类型的 content / filesSnapshot 正文不重复落 DB，只记 objectKey 指针），
 *   回滚时读取目标版本快照还原正文并写入新的当前 head 目录；非技能资产仍按原逻辑存 DB；
 * - S3 上传在 DB 事务回滚时补偿删除；旧 head 与被裁剪快照的 S3 删除放在事务提交之后。
 *
 * 与 AssetsService 的依赖方向：本服务只直查 Prisma，不反向依赖 AssetsService，
 * AssetsService 单向注入本服务，无循环。
 */

import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  ErrorCode,
  MAX_REVISION_HISTORY,
  type AssetDto,
  type AssetRevisionDetailDto,
  type AssetRevisionDto,
  type AssetType,
  type ListRevisionsQuery,
  type Paginated,
  type ReplaceFilesInput,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { containsSecret } from './secret-detector.js';
import {
  ASSET_FILE_SELECT,
  ASSET_WITH_FILES_SELECT,
  toAssetWithFilesDto,
  type AssetWithFilesRecord,
} from './assets.mapper.js';
import {
  SkillStorageService,
  type PrunableSnapshotRow,
} from './skill-storage.service.js';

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

/** 记忆向量列的目标 scope / 来源类型（与 knowledge-index 同一口径） */
const SOURCE_MEMORY = 'memory';

@Injectable()
export class RevisionService {
  private readonly logger = new Logger(RevisionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgeIndex: KnowledgeIndexService,
    private readonly skillStorage: SkillStorageService,
  ) {}

  /**
   * 创建版本快照：默认先把 currentVersion +1（乐观锁），写入 version = 新 currentVersion 的快照。
   * - options.advanceVersion = false：创建资产时的「初始版本」，currentVersion 保持 1、落 v1 快照；
   * - options.applyInTx：在同一事务内先执行字段/文件更新再快照，保证快照记录的是变更后的新状态。
   * 事务保证「内容变更 + 写快照 + 推进版本号 + 裁剪旧快照」原子完成。返回写入的版本号。
   */
  async createSnapshot(
    assetId: string,
    changedBy: RevisionChangedBy,
    changeNote?: string,
    options?: {
      advanceVersion?: boolean;
      applyInTx?: (tx: Prisma.TransactionClient) => Promise<void>;
    },
  ): Promise<number> {
    const advanceVersion = options?.advanceVersion !== false;
    const applyInTx = options?.applyInTx;
    const outcome = await this.withSnapshotRetry(() =>
      this.runInSnapshotTx(async (tx, uploaded) => {
        if (applyInTx) await applyInTx(tx);
        return this.snapshotInTx(tx, assetId, changedBy, changeNote, uploaded, advanceVersion);
      }),
    );
    await this.skillStorage.deleteSnapshotObjects(outcome.pruned);
    return outcome.version;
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

    const resolved = await this.skillStorage.readRevisionContent(record);
    return {
      id: record.id,
      version: record.version,
      title: record.title,
      changeNote: record.changeNote,
      changedBy: record.changedBy,
      content: resolved.content,
      tags: record.tags,
      category: record.category,
      scope: record.scope,
      filesSnapshot: resolved.files,
      createdAt: record.createdAt.toISOString(),
    };
  }

  /**
   * 回滚到指定版本：
   * 1. 校验归属并读取目标版本（不存在 404）；
   * 2. 用目标版本字段覆盖 asset（title/content/tags/category/scope；
   *    历史版本本就在 MAX_ASSET_CONTENT_LENGTH 限内，直接信任不再截断），
   *    并用目标版本 filesSnapshot 覆盖 agent_asset_files（保留 assetId+path 唯一约束）；
   * 3. 事务内推进 currentVersion +1 并落一条新版本快照（内容 = 目标版本内容）。
   *    回滚前的状态本就保存在原 currentVersion 的快照中，再回滚到该版本即可撤销；
   * 4. type=memory 时触发向量重索引（fire-and-forget，失败不阻断）。
   */
  async rollback(
    userId: string,
    assetId: string,
    version: number,
    changedBy: RevisionChangedBy,
    changeNote?: string,
  ): Promise<AssetDto> {
    const ownAsset = await this.requireOwnAsset(userId, assetId);
    const isSkill = ownAsset.type === 'skill';

    const target = await this.prisma.assetRevision.findUnique({
      where: { assetId_version: { assetId, version } },
    });
    if (!target) {
      throw this.notFound('目标版本不存在');
    }
    const targetResolved = await this.skillStorage.readRevisionContent(target);

    // skill：先把目标版本完整文件树写入新 head 目录（事务外做 S3 IO，失败则 DB 不变）
    const newHead = isSkill
      ? await this.skillStorage.writeHeadTree(assetId, targetResolved.content, targetResolved.files)
      : null;

    let outcome: {
      record: AssetWithFilesRecord;
      pruned: PrunableSnapshotRow[];
      oldHeadKeys: string[];
    };
    try {
      outcome = await this.withSnapshotRetry(() =>
        this.runInSnapshotTx(async (tx, uploaded) => {
          const oldHeadKeys = await this.captureOldHeadKeys(tx, assetId, isSkill);

          await tx.agentAsset.update({
            where: { id: assetId },
            data: {
              title: target.title,
              content: targetResolved.content,
              ...(newHead ? { mainObjectKey: newHead.mainObjectKey } : {}),
              tags: target.tags,
              category: target.category,
              scope: target.scope,
            },
          });

          const filesToWrite = newHead
            ? newHead.files
            : targetResolved.files.map((file) => ({ path: file.path, objectKey: '', isExecutable: file.isExecutable }));
          await tx.agentAssetFile.deleteMany({ where: { assetId } });
          if (filesToWrite.length > 0) {
            await tx.agentAssetFile.createMany({
              data: filesToWrite.map((file) => ({
                assetId,
                path: file.path,
                content: newHead ? '' : (targetResolved.files.find((f) => f.path === file.path)?.content ?? ''),
                objectKey: file.objectKey,
                isExecutable: file.isExecutable,
              })),
            });
          }

          // 回滚生成一个新版本（内容 = 目标版本），原 currentVersion 快照仍保留回滚前状态可撤销
          const snap = await this.snapshotInTx(
            tx,
            assetId,
            changedBy,
            changeNote ?? `回滚到 v${version}`,
            uploaded,
          );

          const final = await this.loadFinalAsset(tx, assetId);
          if (!final) throw this.notFound('资产不存在');
          return { record: final, pruned: snap.pruned, oldHeadKeys };
        }),
      );
    } catch (error) {
      if (newHead) await this.skillStorage.deleteKeysBestEffort(newHead.keys);
      throw error;
    }

    await this.skillStorage.deleteSnapshotObjects(outcome.pruned);
    await this.skillStorage.deleteKeysBestEffort(outcome.oldHeadKeys);

    if (outcome.record.type === 'memory') {
      this.scheduleMemoryReindex(outcome.record.id);
    }

    return {
      ...toAssetWithFilesDto(outcome.record),
      content: targetResolved.content,
      files: targetResolved.files,
    };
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
    const ownAsset = await this.requireOwnAsset(userId, assetId);
    const isSkill = ownAsset.type === 'skill';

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

    // skill：附属文件写入新的完整 head 目录（含当前 SKILL.md 一并打包成自洽目录）
    let newHead: Awaited<ReturnType<SkillStorageService['writeHeadTree']>> | null = null;
    if (isSkill) {
      const currentMain = await this.prisma.agentAsset.findUniqueOrThrow({
        where: { id: assetId },
        select: { type: true, content: true, mainObjectKey: true },
      });
      const mainText = await this.skillStorage.readMainText(currentMain);
      newHead = await this.skillStorage.writeHeadTree(assetId, mainText, input.files);
    }

    let outcome: {
      record: AssetWithFilesRecord;
      pruned: PrunableSnapshotRow[];
      oldHeadKeys: string[];
    };
    try {
      outcome = await this.withSnapshotRetry(() =>
        this.runInSnapshotTx(async (tx, uploaded) => {
          const oldHeadKeys = await this.captureOldHeadKeys(tx, assetId, isSkill);
          await tx.agentAssetFile.deleteMany({ where: { assetId } });
          if (input.files.length > 0) {
            await tx.agentAssetFile.createMany({
              data: input.files.map((file, index) => ({
                assetId,
                path: file.path,
                content: newHead ? '' : file.content,
                objectKey: newHead?.files[index]?.objectKey ?? '',
                isExecutable: file.isExecutable,
              })),
            });
          }
          if (newHead) {
            await tx.agentAsset.update({
              where: { id: assetId },
              data: { mainObjectKey: newHead.mainObjectKey },
            });
          }

          // 整体替换 = 内容变更：替换后的状态落快照并推进版本号
          const snap = await this.snapshotInTx(
            tx,
            assetId,
            changedBy,
            '更新附属文件',
            uploaded,
          );

          const final = await this.loadFinalAsset(tx, assetId);
          if (!final) throw this.notFound('资产不存在');
          return { record: final, pruned: snap.pruned, oldHeadKeys };
        }),
      );
    } catch (error) {
      if (newHead) await this.skillStorage.deleteKeysBestEffort(newHead.keys);
      throw error;
    }

    await this.skillStorage.deleteSnapshotObjects(outcome.pruned);
    await this.skillStorage.deleteKeysBestEffort(outcome.oldHeadKeys);

    return this.skillStorage.hydrateAssetDto(outcome.record);
  }

  /** 裁剪旧快照：只保留最新 MAX_REVISION_HISTORY 条（同步清理被删快照的 S3 副本） */
  async pruneOld(assetId: string): Promise<void> {
    const pruned = await this.prisma.$transaction((tx) => this.pruneInTx(tx, assetId));
    await this.skillStorage.deleteSnapshotObjects(pruned);
  }

  /* ------------------------------ 内部工具 ------------------------------ */

  /** 事务内查最终资产（含附属文件指针） */
  private loadFinalAsset(tx: Prisma.TransactionClient, assetId: string) {
    return tx.agentAsset.findFirst({
      where: { id: assetId },
      select: ASSET_WITH_FILES_SELECT,
    });
  }

  /** 捕获当前 head 目录在 S3 的 key（仅 skill 需要清理，提交后删除） */
  private async captureOldHeadKeys(
    tx: Prisma.TransactionClient,
    assetId: string,
    isSkill: boolean,
  ): Promise<string[]> {
    if (!isSkill) return [];
    const [asset, files] = await Promise.all([
      tx.agentAsset.findUnique({ where: { id: assetId }, select: { mainObjectKey: true } }),
      tx.agentAssetFile.findMany({ where: { assetId }, select: { objectKey: true } }),
    ]);
    return [
      ...(asset?.mainObjectKey ? [asset.mainObjectKey] : []),
      ...files.map((file) => file.objectKey).filter((key) => Boolean(key)),
    ];
  }

  /**
   * 事务包装：事务内上传到 S3 的 keys 统一收集；若事务回滚，
   * 本次尝试上传的所有对象均未被任何已提交记录引用（key 含独立 UUID），统一补偿删除。
   */
  private async runInSnapshotTx<T>(
    fn: (tx: Prisma.TransactionClient, uploaded: string[]) => Promise<T>,
  ): Promise<T> {
    const uploaded: string[] = [];
    try {
      return await this.prisma.$transaction((tx) => fn(tx, uploaded));
    } catch (error) {
      await this.skillStorage.deleteKeysBestEffort(uploaded);
      throw error;
    }
  }

  /**
   * 事务内（调用方需已把变更写入 DB）按当前库内状态创建快照并推进版本号 + 裁剪旧快照。
   * advanceVersion=false 用于初始版本：保持 currentVersion 不变，快照版本号取当前 currentVersion。
   * 乐观锁推进成功后，若为 skill 则把当前主文件与附属文件副本上传到独立 revisions 目录；
   * 返回快照版本号与被裁剪掉的快照指针（S3 删除须等事务提交后）。
   */
  private async snapshotInTx(
    tx: Prisma.TransactionClient,
    assetId: string,
    changedBy: RevisionChangedBy,
    changeNote: string | undefined,
    uploaded: string[],
    advanceVersion = true,
  ): Promise<{ version: number; pruned: PrunableSnapshotRow[] }> {
    const asset = await tx.agentAsset.findUnique({
      where: { id: assetId },
      select: {
        id: true,
        type: true,
        currentVersion: true,
        title: true,
        content: true,
        mainObjectKey: true,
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
    // 推进失败（count === 0）说明另一端已抢先写入，在写 S3 之前短路，不产生无用对象。
    const nextVersion = advanceVersion ? asset.currentVersion + 1 : asset.currentVersion;
    const advanced = await tx.agentAsset.updateMany({
      where: { id: assetId, currentVersion: asset.currentVersion },
      data: advanceVersion ? { currentVersion: { increment: 1 } } : { currentVersion: asset.currentVersion },
    });
    if (advanced.count === 0) {
      throw new SnapshotVersionConflictError();
    }

    const isSkill = asset.type === 'skill';
    let snapshotMainObjectKey = '';
    let snapshotContent = asset.content;
    let filesSnapshot: unknown;

    if (isSkill) {
      const [mainText, resolvedFiles] = await Promise.all([
        this.skillStorage.readMainText(asset),
        this.skillStorage.readFilesText(files),
      ]);
      const copy = await this.skillStorage.writeRevisionCopy(
        assetId,
        nextVersion,
        mainText,
        resolvedFiles,
      );
      uploaded.push(...copy.keys);
      snapshotMainObjectKey = copy.mainObjectKey;
      snapshotContent = ''; // 正文存 S3，DB content 列置空
      filesSnapshot = copy.files;
    } else {
      filesSnapshot = files.map((file) => ({
        path: file.path,
        content: file.content,
        isExecutable: file.isExecutable,
      }));
    }

    await tx.assetRevision.create({
      data: {
        assetId,
        version: nextVersion,
        title: asset.title,
        content: snapshotContent,
        mainObjectKey: snapshotMainObjectKey,
        tags: asset.tags,
        category: asset.category,
        scope: asset.scope,
        filesSnapshot: filesSnapshot as Prisma.InputJsonValue,
        changeNote: changeNote ?? null,
        changedBy,
      },
    });

    const pruned = await this.pruneInTx(tx, assetId);

    return { version: nextVersion, pruned };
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

  /** 保留最新 MAX_REVISION_HISTORY 条，删除更旧的 DB 行并返回其指针供提交后清理 S3 */
  private async pruneInTx(tx: Prisma.TransactionClient, assetId: string): Promise<PrunableSnapshotRow[]> {
    const stale = await tx.assetRevision.findMany({
      where: { assetId },
      orderBy: { version: 'desc' },
      skip: MAX_REVISION_HISTORY,
      select: { id: true, version: true, mainObjectKey: true, filesSnapshot: true },
    });
    if (stale.length === 0) {
      return [];
    }

    await tx.assetRevision.deleteMany({
      where: { assetId, id: { in: stale.map((record) => record.id) } },
    });
    return stale.map((record) => ({
      mainObjectKey: record.mainObjectKey,
      filesSnapshot: record.filesSnapshot,
    }));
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
  private async requireOwnAsset(userId: string, assetId: string): Promise<{ id: string; type: AssetType }> {
    const asset = await this.prisma.agentAsset.findFirst({
      where: { id: assetId, userId },
      select: { id: true, type: true },
    });
    if (!asset) {
      throw this.notFound('资产不存在');
    }
    return asset;
  }

  private notFound(message: string): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message,
    });
  }
}
