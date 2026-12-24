import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import {
  DEFAULT_MEMORY_SEARCH_LIMIT,
  ErrorCode,
  MAX_ASSET_CONTENT_LENGTH,
  type AssetDto,
  type AssetListQuery,
  type AssetStatsDto,
  type AssetType,
  type CreateAssetInput,
  type MemorySaveInput,
  type MemorySearchInput,
  type Paginated,
  type SyncPayloadDto,
  type UpdateAssetInput,
  type UpdateSourceInput,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { selectProvidedFields } from '../../common/patch/provided-fields.js';
import { Prisma } from '../../generated/prisma/client.js';
import { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { EmbeddingClientService } from '../llm/embedding-client.service.js';
import { ASSET_SELECT, ASSET_WITH_FILES_SELECT, ANCHOR_SELECT, toAssetDto, toAssetWithFilesDto, toAnchorDto, type AssetRecord } from './assets.mapper.js';
import { AssetAuditService } from './asset-audit.service.js';
import { RefinementService } from './refinement.service.js';
import { DedupService } from './dedup.service.js';
import { containsSecret } from './secret-detector.js';
import { RevisionService, type RevisionChangedBy } from './revision.service.js';
import { SkillStorageService, mapWithConcurrency } from './skill-storage.service.js';

/** 记忆向量列的目标 scope（与 knowledge-index 同一口径） */
const SCOPE_PERSONAL = 'personal';
/** 记忆向量索引的来源类型 */
const SOURCE_MEMORY = 'memory';
/** 技能主文件名：内容存在 agent_assets.content，不出现在附属文件里 */
const SKILL_MAIN_FILE = 'SKILL.md';

/** 记忆捕获结果：pending 入库或去重合并进既有条目 */
export type MemoryCaptureResult = {
  id: string;
  status: string;
  /** true = 去重命中，已合并进既有条目（未新增） */
  merged: boolean;
  /** true = 经 LLM 提炼；false = 提炼失败降级原样入库 */
  refined: boolean;
  /** 语义相似度分数（仅合并路径有值） */
  similarity: number | null;
};

/** 记忆检索精简目录条目（category 在库中可空，如实回传 null） */
export type MemorySearchItem = {
  id: string;
  title: string;
  category: string | null;
  scope: string;
};

/** 记忆检索结果（Phase 2 由 CLI 检索端点直接返回该结构） */
export type MemorySearchResult = {
  query: string;
  mode: 'semantic' | 'keyword';
  degradedReason: string | null;
  items: MemorySearchItem[];
};

/** 语义路径的原生行：每个 asset 取命中最好的一块 */
type MemoryChunkRow = {
  id: string;
  title: string;
  category: string | null;
  scope: string;
  score: number | null;
};

/** ILIKE / contains 通配符转义（与 KnowledgeSearchService 同一口径） */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * 资产核心服务：记忆 / 规则 / 技能的 CRUD、策展流转、捕获闭环与同步。
 *
 * 所有查询以 userId 收窄，按 id 访问一律 findFirst({ id, userId })，
 * 查不到就 404（不泄露存在性）。
 */
@Injectable()
export class AssetsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AssetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgeIndex: KnowledgeIndexService,
    private readonly embeddings: EmbeddingClientService,
    private readonly audit: AssetAuditService,
    private readonly refinement: RefinementService,
    private readonly dedup: DedupService,
    private readonly revisions: RevisionService,
    private readonly skillStorage: SkillStorageService,
  ) {}

  /** 应用启动完成后后台迁移存量技能文件到 S3（内部全捕获，不阻塞启动） */
  onApplicationBootstrap(): void {
    void this.skillStorage.migrateLegacyToS3();
  }

  /**
   * 创建资产。创建成功后写「初始版本」v1 快照，currentVersion 保持 1（即当前内容的版本号）。
   * changedBy 参数化记录快照触发来源。
   *
   * 状态口径：记忆是「捕获 → 待审」，统一落 pending 进收件箱；
   * 规则 / 技能是用户或 CLI 主动编写的产物（不是 agent 捕获），创建即 active，
   * 否则不会进入 listActiveForSync，新建后还要去收件箱二次确认才能被 sync 拉取。
   */
  async create(
    userId: string,
    input: CreateAssetInput,
    changedBy: RevisionChangedBy = 'web',
  ): Promise<AssetDto> {
    // 密钥检测：与记忆捕获通道同一红线（rule / skill 等创建入口此前无防线）
    this.assertNoSecret(input.content, userId, 'asset.create');

    // 附属文件：只有技能可以携带，且与主体同事务写入（导入 zip / 文件夹一次成型）
    const files = input.files ?? [];
    if (files.length > 0) {
      if (input.type !== 'skill') {
        throw new BadRequestException({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: '仅技能支持附属文件',
        });
      }
      // (assetId, path) 唯一约束：同批次重复 path 提前给 400
      const paths = files.map((file) => file.path);
      if (new Set(paths).size !== paths.length) {
        throw new BadRequestException({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: '文件路径重复，同一资产内 path 必须唯一',
        });
      }
      if (paths.includes(SKILL_MAIN_FILE)) {
        throw new BadRequestException({
          statusCode: 400,
          code: ErrorCode.VALIDATION_ERROR,
          message: 'SKILL.md 是主文件，请作为技能主内容提交，不要放入附属文件',
        });
      }
      // 密钥检测：附属文件会被 CLI sync 渲染到本机磁盘，逐文件把关（整批拒绝并指明 path）
      for (const file of files) {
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
    }

    const data: Prisma.AgentAssetUncheckedCreateInput = {
      userId,
      type: input.type,
      title: input.title ?? '',
      content: input.content,
      status: input.type === 'memory' ? 'pending' : 'active',
      scope: input.scope ?? 'user',
      tags: input.tags ?? '',
    };
    if (input.category) data.category = input.category;
    if (input.projectAnchorId) data.projectAnchorId = input.projectAnchorId;
    if (input.sourceHarness) data.sourceHarness = input.sourceHarness;
    if (input.rawInput) data.rawInput = input.rawInput;
    // 来源追踪字段：CLI skill create 会带上 .mosaic.json 的来源信息，此前未透传被丢弃
    if (input.sourceUrl) data.sourceUrl = input.sourceUrl;
    if (input.generationMethod) data.generationMethod = input.generationMethod;
    if (input.derivedFromId) data.derivedFromId = input.derivedFromId;
    if (input.authorName) data.authorName = input.authorName;
    if (input.authorUrl) data.authorUrl = input.authorUrl;

    let record: AssetRecord;
    if (input.type === 'skill') {
      // 技能：SKILL.md + 附属文件先上传 S3 新 head 目录，再落库（DB 只存指针 + 主文件摘要缓存）
      const skillId = randomUUID();
      const head = await this.skillStorage.writeHeadTree(skillId, input.content, files);
      try {
        record = await this.prisma.$transaction(async (tx) => {
          const created = await tx.agentAsset.create({
            data: { ...data, id: skillId, mainObjectKey: head.mainObjectKey },
            select: ASSET_SELECT,
          });
          if (files.length > 0) {
            await tx.agentAssetFile.createMany({
              data: head.files.map((file) => ({
                assetId: created.id,
                path: file.path,
                content: '', // 正文存 S3，不留 DB 副本
                objectKey: file.objectKey,
                isExecutable: file.isExecutable,
              })),
            });
          }
          return created;
        });
      } catch (error) {
        await this.skillStorage.deleteKeysBestEffort(head.keys);
        throw error;
      }
    } else {
      record = await this.prisma.agentAsset.create({ data, select: ASSET_SELECT });
    }

    // 初始版本快照：version=1 记录创建时的内容（含附属文件），currentVersion 保持为 1
    const snapshotVersion = await this.revisions.createSnapshot(record.id, changedBy, '初始版本', {
      advanceVersion: false,
    });
    record.currentVersion = snapshotVersion;

    return toAssetDto(record);
  }

  /* ================== 捕获闭环与检索（CLI 捕获端点用，Phase 2 挂 POST /assets/memories） ================== */

  /**
   * 记忆捕获闭环：密钥检测 → LLM 提炼 → 语义去重 → pending 入库 → 触发索引。
   *
   * 三道关卡的降级口径（不阻断捕获）：
   * - 密钥命中：直接拒收（红线，不降级），抛 ASSET_SECRET_DETECTED；
   * - 提炼失败：RefinementService 内部降级为原样入库；
   * - 去重命中：合并进已有条目（追加补充上下文）并返回其 id，不新增。
   */
  async createMemoryWithCapture(
    userId: string,
    input: MemorySaveInput,
    tokenId?: string | null,
  ): Promise<MemoryCaptureResult> {
    // 1) 密钥检测：命中即拒收，绝不落库（不回显匹配内容，只给模式名）
    const secret = containsSecret(input.content);
    if (secret.detected) {
      this.audit.log(userId, tokenId ?? null, 'memory.save', `rejected secret patterns=${secret.patterns.join(',')}`);
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.ASSET_SECRET_DETECTED,
        message: '检测到内容可能包含密钥或凭据，已拒绝保存。请移除敏感信息后重试。',
        details: { patterns: secret.patterns },
      });
    }

    // projectFingerprint → 当前用户名下已存在的锚点 id（不存在则不关联，不自动建锚点；不跨用户共享）
    let projectAnchorId: string | undefined;
    if (input.projectFingerprint) {
      const anchor = await this.prisma.projectAnchor.findFirst({
        where: { userId, fingerprint: input.projectFingerprint },
        select: { id: true },
      });
      if (anchor) projectAnchorId = anchor.id;
    }

    // 2) 提炼：失败时服务内部降级为原样入库
    const refined = await this.refinement.refine(userId, input.content);
    // 入参显式给出的 category / scope 优先于模型推断
    const category = input.category ?? refined.category;
    const scope = input.scope ?? 'user';

    // 3) 去重：命中则合并进已有条目
    const dedupResult = await this.dedup.checkDuplicate({
      userId,
      title: refined.title,
      content: refined.content,
      category,
      scope,
      projectAnchorId: projectAnchorId ?? null,
    });
    if (dedupResult.isDuplicate && dedupResult.existingId) {
      const merged = await this.mergeIntoExisting(userId, dedupResult.existingId, input.content);
      if (merged) {
        this.audit.log(
          userId,
          tokenId ?? null,
          'memory.save',
          `merged id=${merged.id} status=${merged.status} similarity=${dedupResult.similarity ?? 'title'}`,
        );
        return {
          id: merged.id,
          status: merged.status,
          merged: true,
          refined: refined.refined,
          similarity: dedupResult.similarity ?? null,
        };
      }
      // 合并目标已不存在（并发归档/删除）→ 落回新增路径
    }

    // 4) 入库：使用提炼后的结构化字段创建 pending 资产
    // 捕获闭环的快照触发来源按通道区分：PAT 走 CLI，会话走 Web
    const asset = await this.create(
      userId,
      {
        type: 'memory',
        title: refined.title,
        content: refined.content,
        category,
        scope,
        tags: refined.tags,
        projectAnchorId,
        sourceHarness: input.harness,
        rawInput: input.content,
      },
      tokenId ? 'cli' : 'web',
    );

    // 5) 触发向量化索引（fire-and-forget，失败不阻断）。
    // 注意：pending 记忆不会被索引管线收录（loadSource 只取 active），
    // 真正入索引发生在用户确认（confirm）时；这里保留触发点以便未来放宽。
    try {
      this.knowledgeIndex.schedule(SOURCE_MEMORY, asset.id);
    } catch (error) {
      this.logger.warn(`记忆索引触发失败（忽略）：${error instanceof Error ? error.message : String(error)}`);
    }

    this.audit.log(userId, tokenId ?? null, 'memory.save', `id=${asset.id} status=${asset.status} refined=${refined.refined}`);
    return { id: asset.id, status: asset.status, merged: false, refined: refined.refined, similarity: null };
  }

  /**
   * 记忆检索：语义检索 active 记忆，向量化不可用或异常时降级关键词匹配。
   * 只检索 active（pending 不参与检索）。
   */
  async searchMemories(
    userId: string,
    input: MemorySearchInput,
    tokenId?: string | null,
  ): Promise<MemorySearchResult> {
    const q = input.q.trim();
    const limit = input.limit ?? DEFAULT_MEMORY_SEARCH_LIMIT;

    let result: MemorySearchResult;
    const outcome = await this.embeddings.embedTexts(userId, [q]);
    if (outcome.status === 'ready' && outcome.vectors[0]) {
      try {
        result = await this.semanticMemorySearch(userId, q, input, limit, outcome.vectors[0]);
      } catch (error) {
        this.logger.error(`记忆语义检索异常，降级关键词：${String(error)}`);
        result = await this.keywordMemorySearch(userId, q, input, limit, '语义检索异常，已降级关键词匹配');
      }
      // 语义命中为空时补一次关键词，避免向量假阴性
      if (result.items.length === 0) {
        const fallback = await this.keywordMemorySearch(userId, q, input, limit, null);
        if (fallback.items.length > 0) result = fallback;
      }
    } else {
      const reason =
        outcome.status === 'unavailable'
          ? outcome.reason
          : outcome.status === 'failed'
            ? `向量化失败：${outcome.message}`
            : '向量化返回了空结果';
      result = await this.keywordMemorySearch(userId, q, input, limit, reason);
    }

    this.audit.log(userId, tokenId ?? null, 'memory.search', `mode=${result.mode} hits=${result.items.length}`);
    return result;
  }

  /** 按 ID 获取（userId 收窄） */
  async findById(userId: string, id: string): Promise<AssetDto | null> {
    const record = await this.prisma.agentAsset.findFirst({
      where: { id, userId },
      select: ASSET_SELECT,
    });
    if (!record) return null;

    const anchorName = await this.getAnchorName(record.projectAnchorId);
    return toAssetDto(record, anchorName);
  }

  /** 详情（含技能附属文件）；查不到抛 404（不泄露存在性） */
  async getDetail(userId: string, id: string): Promise<AssetDto> {
    const record = await this.prisma.agentAsset.findFirst({
      where: { id, userId },
      select: ASSET_WITH_FILES_SELECT,
    });
    if (!record) {
      throw this.notFound('资产不存在');
    }

    const anchorName = await this.getAnchorName(record.projectAnchorId);
    return this.skillStorage.hydrateAssetDto(record, anchorName);
  }

  /** 更新来源追踪字段（PATCH 语义，null 表示清空）；只动来源列，不触发内容快照、不改 currentVersion */
  async updateSource(userId: string, id: string, input: UpdateSourceInput): Promise<AssetDto> {
    await this.requireOwn(userId, id);

    const patch = selectProvidedFields(input);
    const data: Prisma.AgentAssetUncheckedUpdateInput = {};
    if (patch.sourceUrl !== undefined) data.sourceUrl = patch.sourceUrl;
    if (patch.generationMethod !== undefined) data.generationMethod = patch.generationMethod;
    if (patch.derivedFromId !== undefined) data.derivedFromId = patch.derivedFromId;
    if (patch.authorName !== undefined) data.authorName = patch.authorName;
    if (patch.authorUrl !== undefined) data.authorUrl = patch.authorUrl;

    const record = await this.prisma.agentAsset.update({
      where: { id },
      data,
      select: ASSET_SELECT,
    });

    const anchorName = await this.getAnchorName(record.projectAnchorId);
    return toAssetDto(record, anchorName);
  }

  /** 按类型列表（分页 + 筛选） */
  async listByType(userId: string, type: AssetType, query: AssetListQuery): Promise<Paginated<AssetDto>> {
    const where: Prisma.AgentAssetWhereInput = { userId, type };
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
    if (query.scope) where.scope = query.scope;
    if (query.projectAnchorId) where.projectAnchorId = query.projectAnchorId;

    return this.paginate(where, query);
  }

  /** 收件箱：pending 状态列表 */
  async inbox(userId: string, query: AssetListQuery): Promise<Paginated<AssetDto>> {
    const where: Prisma.AgentAssetWhereInput = { userId, status: 'pending' };
    if (query.category) where.category = query.category;
    if (query.scope) where.scope = query.scope;
    if (query.projectAnchorId) where.projectAnchorId = query.projectAnchorId;

    return this.paginate(where, query);
  }

  /**
   * 更新资产。在同一事务内先写入新字段、再把 currentVersion +1 并落新版本快照
   * （快照记录变更后的新状态，version = 新 currentVersion）。
   * changeNote 优先用调用方备注，否则记「更新内容」。
   */
  async update(
    userId: string,
    id: string,
    input: UpdateAssetInput,
    changedBy: RevisionChangedBy = 'web',
  ): Promise<AssetDto> {
    const existing = await this.requireOwn(userId, id);

    const patch = selectProvidedFields(input);
    // 密钥检测：仅当 patch 携带 content 字段时把关
    this.assertNoSecret(patch.content, userId, 'asset.update');

    const data: Prisma.AgentAssetUncheckedUpdateInput = {};
    if (patch.title !== undefined) data.title = patch.title;
    if (patch.content !== undefined) data.content = patch.content;
    if (patch.category !== undefined) data.category = patch.category;
    if (patch.scope !== undefined) data.scope = patch.scope;
    if (patch.tags !== undefined) data.tags = patch.tags;
    if (patch.status !== undefined) data.status = patch.status;
    if (patch.projectAnchorId !== undefined) data.projectAnchorId = patch.projectAnchorId;

    // skill 且正文变更：先把新 SKILL.md 传到 S3 新 head 目录（事务外 IO），事务内换 mainObjectKey 指针
    const skillMainUpload =
      existing.type === 'skill' && patch.content !== undefined
        ? await this.skillStorage.writeHeadMain(id, patch.content)
        : null;
    if (skillMainUpload) {
      data.mainObjectKey = skillMainUpload.mainObjectKey;
    }

    let snapshotVersion: number;
    try {
      snapshotVersion = await this.revisions.createSnapshot(id, changedBy, input.changeNote ?? '更新内容', {
        applyInTx: async (tx) => {
          await tx.agentAsset.update({ where: { id }, data });
        },
      });
    } catch (error) {
      if (skillMainUpload) await this.skillStorage.deleteKeysBestEffort(skillMainUpload.keys);
      throw error;
    }

    if (skillMainUpload && existing.mainObjectKey) {
      await this.skillStorage.deleteKeysBestEffort([existing.mainObjectKey]);
    }

    const record = await this.prisma.agentAsset.findUniqueOrThrow({
      where: { id },
      select: ASSET_SELECT,
    });
    record.currentVersion = snapshotVersion;

    const anchorName = await this.getAnchorName(record.projectAnchorId);
    return toAssetDto(record, anchorName);
  }

  /**
   * 确认：pending → active。
   * 快照口径：状态流转不算内容版本，不写快照（内容自创建/上次更新起未变，
   * 已有版本记录覆盖当前内容）；内容版本只在 create / update / 文件替换 / 回滚时产生。
   */
  async confirm(userId: string, id: string): Promise<AssetDto> {
    const record = await this.prisma.agentAsset.findFirst({
      where: { id, userId, status: 'pending' },
      select: ASSET_SELECT,
    });
    if (!record) {
      throw this.notFound('资产不存在或不处于待确认状态');
    }

    const updated = await this.prisma.agentAsset.update({
      where: { id },
      data: { status: 'active' },
      select: ASSET_SELECT,
    });

    // 记忆确认时触发向量索引
    if (updated.type === 'memory') {
      this.indexMemory(userId, updated);
    }

    const anchorName = await this.getAnchorName(updated.projectAnchorId);
    return toAssetDto(updated, anchorName);
  }

  /** 批量确认 */
  async batchConfirm(userId: string, ids: string[]): Promise<number> {
    const result = await this.prisma.agentAsset.updateMany({
      where: { id: { in: ids }, userId, status: 'pending' },
      data: { status: 'active' },
    });

    // 为确认的记忆触发向量索引
    if (result.count > 0) {
      const confirmed = await this.prisma.agentAsset.findMany({
        where: { id: { in: ids }, userId, type: 'memory', status: 'active' },
        select: { id: true, title: true, content: true },
      });
      for (const asset of confirmed) {
        this.indexMemory(userId, asset);
      }
    }

    return result.count;
  }

  /** 丢弃：pending → archived */
  async discard(userId: string, id: string): Promise<void> {
    const result = await this.prisma.agentAsset.updateMany({
      where: { id, userId, status: 'pending' },
      data: { status: 'archived' },
    });
    if (result.count === 0) {
      throw this.notFound('资产不存在或不处于待确认状态');
    }
  }

  /** 归档：active → archived，同步清理向量索引 */
  async archive(userId: string, id: string): Promise<void> {
    const record = await this.prisma.agentAsset.findFirst({
      where: { id, userId, status: 'active' },
      select: { id: true, type: true },
    });
    if (!record) {
      throw this.notFound('资产不存在或不处于生效状态');
    }

    await this.prisma.agentAsset.update({
      where: { id },
      data: { status: 'archived' },
    });

    // 清理向量索引
    if (record.type === 'memory') {
      await this.knowledgeIndex.removeSource('memory', record.id);
    }
  }

  /** 删除（物理删除 + 清理索引） */
  async remove(userId: string, id: string): Promise<void> {
    const record = await this.prisma.agentAsset.findFirst({
      where: { id, userId },
      select: { id: true, type: true },
    });
    if (!record) {
      throw this.notFound('资产不存在');
    }

    await this.prisma.agentAsset.delete({ where: { id } });

    // 技能删除后清理 S3 上的所有版本目录对象
    if (record.type === 'skill') {
      await this.skillStorage.deleteAssetObjects(id);
    }

    // 清理向量索引
    if (record.type === 'memory') {
      await this.knowledgeIndex.removeSource('memory', record.id);
    }
  }

  /** 晋升：active 记忆 → 同 scope 新规则；原记忆标记 promotedToId */
  async promote(userId: string, memoryId: string): Promise<AssetDto> {
    const memory = await this.prisma.agentAsset.findFirst({
      where: { id: memoryId, userId, type: 'memory', status: 'active' },
      select: ASSET_SELECT,
    });
    if (!memory) {
      throw this.notFound('记忆不存在或不处于生效状态');
    }
    if (memory.promotedToId) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '该记忆已被晋升',
      });
    }

    // 创建规则
    const rule = await this.prisma.agentAsset.create({
      data: {
        userId,
        type: 'rule',
        status: 'active',
        scope: memory.scope,
        projectAnchorId: memory.projectAnchorId,
        title: memory.title,
        content: memory.content,
        tags: memory.tags,
      },
      select: ASSET_SELECT,
    });

    // 标记原记忆已晋升
    await this.prisma.agentAsset.update({
      where: { id: memoryId },
      data: { promotedToId: rule.id },
    });

    const anchorName = await this.getAnchorName(rule.projectAnchorId);
    return toAssetDto(rule, anchorName);
  }

  /** CLI sync 用：返回 active 资产（规则+技能全量，记忆精简索引） */
  async listActiveForSync(userId: string, projectAnchorId?: string | null): Promise<SyncPayloadDto> {
    const where: Prisma.AgentAssetWhereInput = { userId, status: 'active' };
    if (projectAnchorId) {
      where.projectAnchorId = projectAnchorId;
    }

    const [memories, rules, skills, anchors] = await Promise.all([
      this.prisma.agentAsset.findMany({
        where: { ...where, type: 'memory' },
        select: ASSET_SELECT,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.agentAsset.findMany({
        where: { ...where, type: 'rule' },
        select: ASSET_SELECT,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.agentAsset.findMany({
        where: { ...where, type: 'skill' },
        select: ASSET_WITH_FILES_SELECT,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.projectAnchor.findMany({
        where: projectAnchorId ? { id: projectAnchorId, userId } : { userId },
        select: ANCHOR_SELECT,
      }),
    ]);

    return {
      memories: memories.map((m) => toAssetDto(m)),
      rules: rules.map((r) => toAssetDto(r)),
      skills: await mapWithConcurrency(skills, 5, (s) => this.skillStorage.hydrateAssetDto(s)),
      anchors: anchors.map(toAnchorDto),
    };
  }

  /** 统计 */
  async stats(userId: string): Promise<AssetStatsDto> {
    const [totalCaptured, totalConfirmed, totalDiscarded, activeMemories, activeRules, activeSkills, pendingCount] =
      await Promise.all([
        this.prisma.agentAsset.count({ where: { userId } }),
        this.prisma.agentAsset.count({ where: { userId, status: 'active' } }),
        this.prisma.agentAsset.count({ where: { userId, status: 'archived' } }),
        this.prisma.agentAsset.count({ where: { userId, type: 'memory', status: 'active' } }),
        this.prisma.agentAsset.count({ where: { userId, type: 'rule', status: 'active' } }),
        this.prisma.agentAsset.count({ where: { userId, type: 'skill', status: 'active' } }),
        this.prisma.agentAsset.count({ where: { userId, status: 'pending' } }),
      ]);

    return {
      totalCaptured,
      totalConfirmed,
      totalDiscarded,
      confirmRate: totalCaptured > 0 ? totalConfirmed / totalCaptured : 0,
      activeMemories,
      activeRules,
      activeSkills,
      pendingCount,
    };
  }

  /* ------------------------------ 内部工具 ------------------------------ */

  /**
   * 密钥检测红线：命中即拒收，绝不落库（不回显匹配内容，只给模式名）。
   * 与 createMemoryWithCapture 的 memory 通道同一异常形态（ASSET_SECRET_DETECTED + details.patterns）。
   */
  private assertNoSecret(content: string | undefined | null, userId: string, action: string): void {
    if (!content) return;

    const secret = containsSecret(content);
    if (secret.detected) {
      this.audit.log(userId, null, action, `rejected secret patterns=${secret.patterns.join(',')}`);
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.ASSET_SECRET_DETECTED,
        message: '检测到内容可能包含密钥或凭据，已拒绝保存。请移除敏感信息后重试。',
        details: { patterns: secret.patterns },
      });
    }
  }

  /** 去重命中时的合并：把新素材作为补充上下文追加到已有条目正文，并触发重索引。目标已不存在时返回 null，由调用方落回新增路径。 */
  private async mergeIntoExisting(
    userId: string,
    existingId: string,
    rawInput: string,
  ): Promise<{ id: string; status: string } | null> {
    const existing = await this.prisma.agentAsset.findFirst({
      where: { id: existingId, userId, type: 'memory' },
      select: { id: true, content: true, status: true },
    });
    if (!existing) return null;

    const supplement = `\n\n---\n补充（${new Date().toISOString()}）：\n${rawInput}`;
    const mergedContent = (existing.content + supplement).slice(0, MAX_ASSET_CONTENT_LENGTH);

    await this.prisma.agentAsset.update({
      where: { id: existing.id },
      data: { content: mergedContent },
    });

    // 内容变了，重新触发索引（fire-and-forget；active 记忆才会真正入索引）
    try {
      this.knowledgeIndex.schedule(SOURCE_MEMORY, existing.id);
    } catch (error) {
      this.logger.warn(`合并后索引触发失败（忽略）：${error instanceof Error ? error.message : String(error)}`);
    }

    return { id: existing.id, status: existing.status };
  }

  /**
   * 语义检索：在 knowledge_chunks（sourceType='memory'）上做余弦相似度，
   * JOIN agent_assets 以过滤 status='active' 并取回 category / scope。
   * 每个记忆取命中最好的一块（GROUP BY + max），按分数降序。
   */
  private async semanticMemorySearch(
    userId: string,
    q: string,
    input: MemorySearchInput,
    limit: number,
    vector: number[],
  ): Promise<MemorySearchResult> {
    // 单引号字符串字面量：双引号会被 Postgres 当成列标识符（JSON.stringify 的坑）
    const vectorParam = Prisma.raw(
      `'[${vector.map((value) => Math.round(value * 1e6) / 1e6).join(',')}]'::vector`,
    );
    const rows = await this.prisma.$queryRaw<MemoryChunkRow[]>(Prisma.sql`
      SELECT
        a."id",
        a."title",
        a."category",
        a."scope",
        max(1 - (k."embedding" <=> ${vectorParam})) AS score
      FROM "knowledge_chunks" k
      JOIN "agent_assets" a ON a."id" = k."source_id"
      WHERE k."scope" = ${SCOPE_PERSONAL}
        AND k."source_type" = ${SOURCE_MEMORY}
        AND k."user_id" = ${userId}
        AND k."embedding" IS NOT NULL
        AND a."user_id" = ${userId}
        AND a."type" = 'memory'
        AND a."status" = 'active'
        ${input.category ? Prisma.sql`AND a."category" = ${input.category}` : Prisma.empty}
        ${input.scope ? Prisma.sql`AND a."scope" = ${input.scope}` : Prisma.empty}
      GROUP BY a."id", a."title", a."category", a."scope"
      ORDER BY score DESC
      LIMIT ${limit}
    `);

    return {
      query: q,
      mode: 'semantic',
      degradedReason: null,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category,
        scope: row.scope,
      })),
    };
  }

  /** 关键词降级：直接查 agent_assets 的 title 子串匹配（只取 active 记忆） */
  private async keywordMemorySearch(
    userId: string,
    q: string,
    input: MemorySearchInput,
    limit: number,
    degradedReason: string | null,
  ): Promise<MemorySearchResult> {
    const where: Prisma.AgentAssetWhereInput = {
      userId,
      type: 'memory',
      status: 'active',
      title: { contains: escapeLikePattern(q), mode: 'insensitive' },
    };
    if (input.category) where.category = input.category;
    if (input.scope) where.scope = input.scope;

    const rows = await this.prisma.agentAsset.findMany({
      where,
      select: { id: true, title: true, category: true, scope: true },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });

    return {
      query: q,
      mode: 'keyword',
      degradedReason,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category,
        scope: row.scope,
      })),
    };
  }

  /** 向量化索引（记忆确认时触发，fire-and-forget） */
  private indexMemory(_userId: string, asset: { id: string; title: string; content: string }): void {
    // 复用现有 RAG 管线：sourceType = 'memory', sourceId = asset.id
    // KnowledgeIndexService.schedule 内部会异步处理，失败不阻断
    this.knowledgeIndex.schedule('memory', asset.id);
  }

  private async paginate(where: Prisma.AgentAssetWhereInput, query: AssetListQuery): Promise<Paginated<AssetDto>> {
    const { page, pageSize } = query;
    const skip = (page - 1) * pageSize;

    const [total, records] = await Promise.all([
      this.prisma.agentAsset.count({ where }),
      this.prisma.agentAsset.findMany({
        where,
        select: ASSET_SELECT,
        orderBy: { updatedAt: 'desc' },
        skip,
        take: pageSize,
      }),
    ]);

    // 批量获取锚点名称
    const anchorIds = [...new Set(records.map((r) => r.projectAnchorId).filter(Boolean))] as string[];
    const anchorNames = new Map<string, string>();
    if (anchorIds.length > 0) {
      const anchors = await this.prisma.projectAnchor.findMany({
        where: { id: { in: anchorIds } },
        select: { id: true, displayName: true },
      });
      for (const a of anchors) {
        anchorNames.set(a.id, a.displayName);
      }
    }

    const items = records.map((r) =>
      toAssetDto(r, r.projectAnchorId ? anchorNames.get(r.projectAnchorId) ?? null : null),
    );

    return {
      items,
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  private async getAnchorName(projectAnchorId: string | null): Promise<string | null> {
    if (!projectAnchorId) return null;
    const anchor = await this.prisma.projectAnchor.findUnique({
      where: { id: projectAnchorId },
      select: { displayName: true },
    });
    return anchor?.displayName ?? null;
  }

  private async requireOwn(userId: string, id: string): Promise<AssetRecord> {
    const record = await this.prisma.agentAsset.findFirst({
      where: { id, userId },
      select: ASSET_SELECT,
    });
    if (!record) {
      throw this.notFound('资产不存在');
    }
    return record;
  }

  private notFound(message: string): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message,
    });
  }
}
