import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { KnowledgeSourceType } from '@maple/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { dayKey } from '../journal/day.util.js';
import { EmbeddingClientService } from '../llm/embedding-client.service.js';
import { chunkSource, type ChunkDraft } from './knowledge-chunker.js';

/** 单来源索引刷新入口的 scope：本期只有个人库（'public' 预留给未来全站对话框） */
const SCOPE_PERSONAL = 'personal';
/** per-source trailing 防抖：autosave 是 1.5s 防抖，embedding 不能被每敲一字打一次 */
const DEBOUNCE_MS = 60_000;
/** 兜底扫描周期：进程重启丢队列 / 上游失败的最终一致通道 */
const SWEEP_INTERVAL_MS = 30 * 60_000;
/** 每轮兜底扫描每种来源最多补刷的数量：不让一次扫描长时间占住串行 worker */
const SWEEP_LIMIT = 50;

type PendingEntry = { timer: NodeJS.Timeout; sourceType: KnowledgeSourceType; sourceId: string };

/** 从库里读出的既有块（embedding 列是 Unsupported，Prisma 只取可映射列） */
type ExistingChunk = {
  chunkIndex: number;
  contentHash: string;
  embeddingModel: string | null;
  embeddedAt: Date | null;
};

type SourceDoc = {
  userId: string;
  title: string;
  body: string;
};

/**
 * 知识库分块索引的唯一维护入口。
 *
 * 铁律与 SearchIndexService 一致：
 * - 失败只记日志绝不抛出——索引问题不能阻断发布 / 保存流程；
 * - 未配置向量模型时整条链路 no-op（文本行仍会写入，供关键词降级），
 *   内容没变（hash 相同且已建向量）则跳过重算；
 * - 只索引内容所有者自己的数据：post 的归属取 space.ownerId，
 *   journal/note 直接取 userId；检索方恒等于所有者，故草稿/私密也索引。
 */
@Injectable()
export class KnowledgeIndexService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KnowledgeIndexService.name);
  private readonly pending = new Map<string, PendingEntry>();
  /** 串行 worker：所有 sync 挂在同一条 promise 链上，避免打爆 embedding 上游与连接池 */
  private queue: Promise<void> = Promise.resolve();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingClientService,
  ) {}

  /** 触发一次「某个源」的索引刷新；重复触发只在防抖窗口末尾执行一次 */
  schedule(sourceType: KnowledgeSourceType, sourceId: string): void {
    const key = `${sourceType}:${sourceId}`;
    const existing = this.pending.get(key);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      this.pending.delete(key);
      this.enqueue(sourceType, sourceId);
    }, DEBOUNCE_MS);
    // 不拖住进程退出（单测 / shutdown 场景）
    timer.unref?.();
    this.pending.set(key, { timer, sourceType, sourceId });
  }

  /** 源被删除时同步清块：不等防抖，也不给兜底扫描留反例 */
  async removeSource(sourceType: KnowledgeSourceType, sourceId: string): Promise<void> {
    const key = `${sourceType}:${sourceId}`;
    const entry = this.pending.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      this.pending.delete(key);
    }
    try {
      await this.prisma.$executeRaw`
        DELETE FROM "knowledge_chunks"
        WHERE "scope" = ${SCOPE_PERSONAL} AND "source_type" = ${sourceType} AND "source_id" = ${sourceId}
      `;
    } catch (error) {
      this.logger.warn(
        `清理知识块失败：${sourceType}=${sourceId} err=${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  onModuleInit(): void {
    this.sweepTimer = setInterval(() => {
      this.enqueueSweep().catch((error) => {
        this.logger.warn(
          `知识索引兜底扫描入队失败：${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }, SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const entry of this.pending.values()) clearTimeout(entry.timer);
    this.pending.clear();
  }

  private enqueue(sourceType: KnowledgeSourceType, sourceId: string): void {
    this.queue = this.queue
      .then(() => this.syncSource(sourceType, sourceId))
      .catch((error) => {
        this.logger.error(
          `知识索引刷新异常：${sourceType}=${sourceId}`,
          error instanceof Error ? error.stack : String(error),
        );
      });
  }

  /** 兜底扫描：先清悬空块，再补「内容变过 / 从未建过块 / 向量缺失」的来源 */
  private async enqueueSweep(): Promise<void> {
    await this.pruneDangling();
    const pairs: Array<{ sourceType: KnowledgeSourceType; sourceId: string }> = [];
    pairs.push(
      ...(await this.scanStalePosts()),
      ...(await this.scanStaleJournal()),
      ...(await this.scanStaleNotes()),
      ...(await this.scanStaleMemories()),
    );
    for (const pair of pairs) this.enqueue(pair.sourceType, pair.sourceId);
    if (pairs.length > 0) {
      this.logger.log(`知识索引兜底扫描：补刷 ${pairs.length} 个来源`);
    }
  }

  private async scanStalePosts(): Promise<Array<{ sourceType: KnowledgeSourceType; sourceId: string }>> {
    // 帖子更新过（或没有块）就重刷；hash 级判断在 syncSource 里做，这里只做粗筛
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT p."id"
      FROM "posts" p
      LEFT JOIN LATERAL (
        SELECT max(k."updated_at") AS max_updated
        FROM "knowledge_chunks" k
        WHERE k."scope" = ${SCOPE_PERSONAL} AND k."source_type" = 'post' AND k."source_id" = p."id"
      ) m ON TRUE
      WHERE m.max_updated IS NULL OR m.max_updated < p."updated_at"
      LIMIT ${SWEEP_LIMIT}
    `);
    return rows.map((row) => ({ sourceType: 'post' as const, sourceId: row.id }));
  }

  private async scanStaleJournal(): Promise<Array<{ sourceType: KnowledgeSourceType; sourceId: string }>> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT d."id"
      FROM "daily_entries" d
      LEFT JOIN LATERAL (
        SELECT max(k."updated_at") AS max_updated
        FROM "knowledge_chunks" k
        WHERE k."scope" = ${SCOPE_PERSONAL} AND k."source_type" = 'journal' AND k."source_id" = d."id"
      ) m ON TRUE
      WHERE d."content_md" <> ''
        AND (m.max_updated IS NULL OR m.max_updated < d."updated_at")
      LIMIT ${SWEEP_LIMIT}
    `);
    return rows.map((row) => ({ sourceType: 'journal' as const, sourceId: row.id }));
  }

  private async scanStaleNotes(): Promise<Array<{ sourceType: KnowledgeSourceType; sourceId: string }>> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT n."id"
      FROM "sticky_notes" n
      LEFT JOIN LATERAL (
        SELECT max(k."updated_at") AS max_updated
        FROM "knowledge_chunks" k
        WHERE k."scope" = ${SCOPE_PERSONAL} AND k."source_type" = 'note' AND k."source_id" = n."id"
      ) m ON TRUE
      WHERE m.max_updated IS NULL OR m.max_updated < n."updated_at"
      LIMIT ${SWEEP_LIMIT}
    `);
    return rows.map((row) => ({ sourceType: 'note' as const, sourceId: row.id }));
  }

  private async scanStaleMemories(): Promise<Array<{ sourceType: KnowledgeSourceType; sourceId: string }>> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT a."id"
      FROM "agent_assets" a
      LEFT JOIN LATERAL (
        SELECT max(k."updated_at") AS max_updated
        FROM "knowledge_chunks" k
        WHERE k."scope" = ${SCOPE_PERSONAL} AND k."source_type" = 'memory' AND k."source_id" = a."id"
      ) m ON TRUE
      WHERE a."type" = 'memory' AND a."status" = 'active'
        AND (m.max_updated IS NULL OR m.max_updated < a."updated_at")
      LIMIT ${SWEEP_LIMIT}
    `);
    return rows.map((row) => ({ sourceType: 'memory' as const, sourceId: row.id }));
  }

  /** 源行已不存在的残留块统一删掉（正常路径走 removeSource，这里兜调用方漏网） */
  private async pruneDangling(): Promise<void> {
    const deletes: Array<[KnowledgeSourceType, string]> = [
      ['post', 'posts'],
      ['journal', 'daily_entries'],
      ['note', 'sticky_notes'],
      ['memory', 'agent_assets'],
    ];
    for (const [sourceType, table] of deletes) {
      try {
        await this.prisma.$executeRawUnsafe(
          `DELETE FROM "knowledge_chunks" k
           WHERE k."scope" = $1 AND k."source_type" = $2
             AND NOT EXISTS (SELECT 1 FROM "${table}" s WHERE s."id" = k."source_id")`,
          SCOPE_PERSONAL,
          sourceType,
        );
      } catch (error) {
        this.logger.warn(
          `清理 ${sourceType} 悬空知识块失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  /** 单个来源的完整同步：读源 → 切块 → hash 比对 → 向量化 → upsert / 删多余 */
  async syncSource(sourceType: KnowledgeSourceType, sourceId: string): Promise<void> {
    let doc: SourceDoc | null;
    try {
      doc = await this.loadSource(sourceType, sourceId);
    } catch (error) {
      this.logger.error(
        `读取知识源失败，跳过索引刷新：${sourceType}=${sourceId}`,
        error instanceof Error ? error.stack : String(error),
      );
      return;
    }

    // 源已删除：清掉它的块
    if (!doc) {
      await this.removeSource(sourceType, sourceId);
      return;
    }

    const chunks = chunkSource(doc.title, doc.body);
    const existing = await this.loadExisting(sourceType, sourceId);
    const existingByIndex = new Map<number, ExistingChunk>(
      existing.map((item) => [item.chunkIndex, item]),
    );

    // 当前模型：只为判断「旧块的模型是否还作数」，解不开凭据就当无模型（no-op）
    const currentModel = await this.embeddings.currentModelId(doc.userId);

    const needsVector: ChunkDraft[] = [];
    const keepIndexes = new Set<number>();
    for (const chunk of chunks) {
      keepIndexes.add(chunk.index);
      const old = existingByIndex.get(chunk.index);
      const embedded =
        old !== undefined &&
        old.contentHash === chunk.hash &&
        old.embeddedAt !== null &&
        (currentModel === null || old.embeddingModel === currentModel);
      if (!embedded) needsVector.push(chunk);
    }

    // 先保证文本行存在（哪怕向量化不可用，关键词降级也要有料可搜）
    for (const chunk of chunks) {
      const old = existingByIndex.get(chunk.index);
      if (old && old.contentHash === chunk.hash) continue;
      await this.upsertChunkRow(doc, sourceType, sourceId, chunk, null, null);
    }

    if (needsVector.length === 0) {
      await this.deleteExtraChunks(sourceType, sourceId, keepIndexes);
      return;
    }

    const outcome = await this.embeddings.embedTexts(
      doc.userId,
      needsVector.map((chunk) => chunk.content),
    );
    if (outcome.status !== 'ready') {
      // unavailable = 没配置/维度不符（常态，warn 一次即可）；failed = 上游抖动（等兜底）
      const reason = outcome.status === 'unavailable' ? outcome.reason : outcome.message;
      this.logger.warn(`知识向量化跳过：${sourceType}=${sourceId}（${reason}）`);
      await this.deleteExtraChunks(sourceType, sourceId, keepIndexes);
      return;
    }

    for (let i = 0; i < needsVector.length; i += 1) {
      await this.upsertChunkRow(
        doc,
        sourceType,
        sourceId,
        needsVector[i]!,
        outcome.vectors[i]!,
        outcome.modelId,
      );
    }
    await this.deleteExtraChunks(sourceType, sourceId, keepIndexes);
  }

  private async loadSource(
    sourceType: KnowledgeSourceType,
    sourceId: string,
  ): Promise<SourceDoc | null> {
    if (sourceType === 'post') {
      const post = await this.prisma.post.findUnique({
        where: { id: sourceId },
        select: {
          title: true,
          summary: true,
          contentMd: true,
          space: { select: { ownerId: true } },
        },
      });
      if (!post) return null;
      const body = [post.summary, post.contentMd].filter(Boolean).join('\n\n');
      return { userId: post.space.ownerId, title: post.title, body };
    }
    if (sourceType === 'journal') {
      const entry = await this.prisma.dailyEntry.findUnique({
        where: { id: sourceId },
        select: { userId: true, contentMd: true, day: true },
      });
      if (!entry) return null;
      // @db.Date 读出的是 UTC 零点，用 dayKey 取 UTC 部件（与 journal 全域同一口径）
      return { userId: entry.userId, title: `${dayKey(entry.day)} 日志`, body: entry.contentMd };
    }
    if (sourceType === 'memory') {
      const asset = await this.prisma.agentAsset.findUnique({
        where: { id: sourceId },
        select: { userId: true, title: true, content: true, status: true },
      });
      if (!asset || asset.status !== 'active') return null;
      return { userId: asset.userId, title: asset.title || '记忆', body: asset.content };
    }
    const note = await this.prisma.stickyNote.findUnique({
      where: { id: sourceId },
      select: { userId: true, content: true, createdAt: true },
    });
    if (!note) return null;
    const firstLine = note.content.split(/\r?\n/).find((line) => line.trim()) ?? '便笺';
    return { userId: note.userId, title: firstLine.slice(0, 40), body: note.content };
  }

  private async loadExisting(
    sourceType: KnowledgeSourceType,
    sourceId: string,
  ): Promise<ExistingChunk[]> {
    return this.prisma.knowledgeChunk.findMany({
      where: { scope: SCOPE_PERSONAL, sourceType, sourceId },
      select: { chunkIndex: true, contentHash: true, embeddingModel: true, embeddedAt: true },
    });
  }

  /**
   * 写一行块 + 向量。embedding 列是 Unsupported，只能走原生 SQL；
   * 向量以 '[...]' 字面量 + ::vector cast（入参只来自数值数组，无注入面）。
   * 注意必须是单引号字符串字面量：JSON.stringify 产出的是双引号，Postgres 会当成列标识符报 42703。
   */
  private async upsertChunkRow(
    doc: SourceDoc,
    sourceType: KnowledgeSourceType,
    sourceId: string,
    chunk: ChunkDraft,
    vector: number[] | null,
    modelId: string | null,
  ): Promise<void> {
    const vectorLiteral = vector
      ? Prisma.raw(`'[${vector.map((value) => Math.round(value * 1e6) / 1e6).join(',')}]'::vector`)
      : Prisma.sql`NULL`;
    await this.prisma.$executeRaw`
      INSERT INTO "knowledge_chunks" (
        "id", "user_id", "scope", "source_type", "source_id", "chunk_index",
        "title", "content", "content_hash", "embedding", "embedding_model", "embedded_at",
        "created_at", "updated_at"
      )
      VALUES (
        ${randomUUID()}, ${doc.userId}, ${SCOPE_PERSONAL}, ${sourceType}, ${sourceId}, ${chunk.index},
        ${doc.title}, ${chunk.content}, ${chunk.hash},
        ${vectorLiteral}, ${modelId},
        ${vector ? new Date() : null},
        now(), now()
      )
      ON CONFLICT ("scope", "source_type", "source_id", "chunk_index") DO UPDATE SET
        "title" = EXCLUDED."title",
        "content" = EXCLUDED."content",
        "content_hash" = EXCLUDED."content_hash",
        "embedding" = EXCLUDED."embedding",
        "embedding_model" = EXCLUDED."embedding_model",
        "embedded_at" = EXCLUDED."embedded_at",
        "updated_at" = now()
    `;
  }

  private async deleteExtraChunks(
    sourceType: KnowledgeSourceType,
    sourceId: string,
    keepIndexes: Set<number>,
  ): Promise<void> {
    const existing = await this.loadExisting(sourceType, sourceId);
    const stale = existing.filter((item) => !keepIndexes.has(item.chunkIndex)).map((item) => item.chunkIndex);
    if (stale.length === 0) return;
    await this.prisma.knowledgeChunk.deleteMany({
      where: { scope: SCOPE_PERSONAL, sourceType, sourceId, chunkIndex: { in: stale } },
    });
  }
}
