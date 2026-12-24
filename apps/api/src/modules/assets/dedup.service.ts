/**
 * 记忆去重：同一事实重复保存不产生重复条目（需求 FR-D4）。
 *
 * 判重口径：语义相似（余弦 > 0.92）+ 同 scope + 同 category = 视为重复。
 * 命中时合并/更新已有条目而非新增。
 * 无向量配置时降级为标题精确匹配（忽略大小写和多余空白）。
 */

import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { EmbeddingClientService } from '../llm/embedding-client.service.js';
import type { AssetScope, MemoryCategory } from '@maple/shared';

export type DedupResult = {
  isDuplicate: boolean;
  existingId?: string;
  /** 相似度分数（仅语义路径） */
  similarity?: number;
};

const SIMILARITY_THRESHOLD = 0.92;

@Injectable()
export class DedupService {
  private readonly logger = new Logger(DedupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingClientService,
  ) {}

  async checkDuplicate(params: {
    userId: string;
    title: string;
    content: string;
    category: MemoryCategory;
    scope: AssetScope;
    projectAnchorId?: string | null;
  }): Promise<DedupResult> {
    const { userId, title, content, category, scope, projectAnchorId } = params;

    // 尝试语义去重
    const semanticResult = await this.semanticDedup(userId, content, category, scope, projectAnchorId);
    if (semanticResult) return semanticResult;

    // 降级：标题精确匹配
    return this.titleDedup(userId, title, category, scope, projectAnchorId);
  }

  private async semanticDedup(
    userId: string,
    content: string,
    category: MemoryCategory,
    scope: AssetScope,
    projectAnchorId?: string | null,
  ): Promise<DedupResult | null> {
    try {
      const outcome = await this.embeddings.embedTexts(userId, [content]);
      if (outcome.status !== 'ready' || !outcome.vectors[0]) {
        return null; // 无向量配置，降级到标题匹配
      }

      const vector = outcome.vectors[0];
      const vectorParam = Prisma.raw(
        `'[${vector.map((v) => Math.round(v * 1e6) / 1e6).join(',')}]'::vector`,
      );

      // 在 knowledge_chunks 中搜索同用户的 memory 类型块
      const rows = await this.prisma.$queryRaw<Array<{ source_id: string; similarity: number }>>(Prisma.sql`
        SELECT k."source_id", 1 - (k."embedding" <=> ${vectorParam}) AS similarity
        FROM "knowledge_chunks" k
        INNER JOIN "agent_assets" a ON a."id" = k."source_id"
        WHERE k."scope" = 'personal'
          AND k."user_id" = ${userId}
          AND k."source_type" = 'memory'
          AND k."embedding" IS NOT NULL
          AND a."status" = 'active'
          AND a."type" = 'memory'
          AND a."category" = ${category}
          AND a."scope" = ${scope}
          ${projectAnchorId ? Prisma.sql`AND a."project_anchor_id" = ${projectAnchorId}` : Prisma.sql`AND a."project_anchor_id" IS NULL`}
        ORDER BY k."embedding" <=> ${vectorParam}
        LIMIT 1
      `);

      if (rows.length > 0 && rows[0].similarity >= SIMILARITY_THRESHOLD) {
        return {
          isDuplicate: true,
          existingId: rows[0].source_id,
          similarity: Math.round(rows[0].similarity * 1000) / 1000,
        };
      }

      return { isDuplicate: false };
    } catch (err) {
      this.logger.warn(`语义去重异常，降级标题匹配：${String(err)}`);
      return null;
    }
  }

  private async titleDedup(
    userId: string,
    title: string,
    category: MemoryCategory,
    scope: AssetScope,
    projectAnchorId?: string | null,
  ): Promise<DedupResult> {
    // 归一化标题：忽略大小写和多余空白
    const normalizedTitle = title.trim().toLowerCase().replace(/\s+/g, ' ');

    const existing = await this.prisma.agentAsset.findFirst({
      where: {
        userId,
        type: 'memory',
        status: 'active',
        category,
        scope,
        projectAnchorId: projectAnchorId ?? null,
        // Prisma 不直接支持 LOWER()，用 mode: 'insensitive' 近似
        title: { equals: normalizedTitle, mode: 'insensitive' },
      },
      select: { id: true },
    });

    if (existing) {
      return { isDuplicate: true, existingId: existing.id };
    }

    return { isDuplicate: false };
  }
}
