import { Injectable, Logger } from '@nestjs/common';
import { performance } from 'node:perf_hooks';
import {
  DEFAULT_KNOWLEDGE_SEARCH_LIMIT,
  MAX_KNOWLEDGE_SNIPPET_CHARS,
  type KnowledgeSearchDto,
  type KnowledgeSearchInput,
  type KnowledgeSearchItemDto,
  type Viewer,
} from '@maple/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { EmbeddingClientService } from '../llm/embedding-client.service.js';

const SCOPE_PERSONAL = 'personal';

type ChunkRow = {
  source_type: string;
  source_id: string;
  title: string;
  content: string;
  score: number | null;
  url: string | null;
  day: string | null;
  space_slug: string | null;
  slug: string | null;
};

/** ILIKE 通配符转义（与 SearchService 同一口径） */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * 知识库语义检索（knowledge.search 工具的领域层）。
 *
 * 权限铁律：这是个人知识库，不是全站搜索——SQL 内联
 * `scope='personal' AND user_id=当前用户`，绝不先查后过滤；
 * 公开 / 私密 / 草稿的区分在这里不存在（检索方恒等于所有者）。
 * 源行已删除的悬空块通过 JOIN 断言（源存在且归属一致）被排除。
 *
 * 降级策略：无向量配置 / 维度不符 / 上游失败 → 对块文本做 ILIKE 子串匹配，
 * mode 标 'keyword' 并给出 degradedReason，保证工具永远有可用结果口径。
 */
@Injectable()
export class KnowledgeSearchService {
  private readonly logger = new Logger(KnowledgeSearchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingClientService,
  ) {}

  async searchForAgent(viewer: Viewer, input: KnowledgeSearchInput): Promise<KnowledgeSearchDto> {
    const userId = viewer.user!.id;
    const q = input.q.trim();
    const limit = input.limit ?? DEFAULT_KNOWLEDGE_SEARCH_LIMIT;
    const startedAt = performance.now();

    const outcome = await this.embeddings.embedTexts(userId, [q]);
    let result: KnowledgeSearchDto;
    if (outcome.status === 'ready' && outcome.vectors[0]) {
      try {
        result = await this.semanticSearch(userId, q, input, limit, outcome.vectors[0]);
      } catch (err) {
        // 语义查询本身报错（SQL/驱动异常）不能让整个工具失败，降级关键词并如实标注
        this.logger.error(`知识语义检索异常，降级关键词：${String(err)}`);
        result = await this.keywordSearch(userId, q, input, limit, '语义检索异常，已降级关键词匹配');
      }
      // 语义命中为空时补一次关键词，避免「明明文里有但向量没抓到」的假阴性
      if (result.items.length === 0) {
        const fallback = await this.keywordSearch(userId, q, input, limit, null);
        if (fallback.items.length > 0) return fallback;
      }
    } else {
      const reason =
        outcome.status === 'unavailable'
          ? outcome.reason
          : outcome.status === 'failed'
            ? `向量化失败：${outcome.message}`
            : '向量化返回了空结果';
      result = await this.keywordSearch(userId, q, input, limit, reason);
    }

    const tookMs = Math.round((performance.now() - startedAt) * 100) / 100;
    if (tookMs > 500) {
      this.logger.warn(`知识检索耗时 ${tookMs}ms 超过 500ms：q=${q.slice(0, 50)} mode=${result.mode}`);
    }
    return result;
  }

  private async semanticSearch(
    userId: string,
    q: string,
    input: KnowledgeSearchInput,
    limit: number,
    vector: number[],
  ): Promise<KnowledgeSearchDto> {
    // 单引号字符串字面量：双引号会被 Postgres 当成列标识符（JSON.stringify 的坑）
    const vectorParam = Prisma.raw(
      `'[${vector.map((value) => Math.round(value * 1e6) / 1e6).join(',')}]'::vector`,
    );
    const rows = await this.prisma.$queryRaw<ChunkRow[]>(Prisma.sql`
      SELECT ${this.selectColumns(Prisma.sql`1 - (k."embedding" <=> ${vectorParam})`)}
      FROM "knowledge_chunks" k
      ${this.sourceJoins()}
      WHERE ${this.commonWhere(userId, input)}
        AND k."embedding" IS NOT NULL
      ORDER BY k."embedding" <=> ${vectorParam}
      LIMIT ${limit}
    `);
    return {
      query: q,
      mode: 'semantic',
      degradedReason: null,
      items: rows.map((row) => this.toItem(row)),
    };
  }

  private async keywordSearch(
    userId: string,
    q: string,
    input: KnowledgeSearchInput,
    limit: number,
    degradedReason: string | null,
  ): Promise<KnowledgeSearchDto> {
    const pattern = `%${escapeLikePattern(q)}%`;
    const rows = await this.prisma.$queryRaw<ChunkRow[]>(Prisma.sql`
      SELECT ${this.selectColumns(Prisma.sql`NULL`)}
      FROM "knowledge_chunks" k
      ${this.sourceJoins()}
      WHERE ${this.commonWhere(userId, input)}
        AND k."content" ILIKE ${pattern}
      ORDER BY k."updated_at" DESC
      LIMIT ${limit}
    `);
    return {
      query: q,
      mode: 'keyword',
      degradedReason,
      items: rows.map((row) => this.toItem(row)),
    };
  }

  /** 两条路径共用的列投影；scoreExpr 由调用方给出（向量距离 / NULL） */
  private selectColumns(scoreExpr: Prisma.Sql) {
    return Prisma.sql`
      k."source_type",
      k."source_id",
      k."title",
      k."content",
      ${scoreExpr} AS score,
      CASE
        WHEN k."source_type" = 'post' THEN '/' || s."slug" || '/posts/' || p."slug"
        WHEN k."source_type" = 'journal' THEN '/journal/log'
        ELSE '/journal/notes'
      END AS url,
      to_char(d."day", 'YYYY-MM-DD') AS day,
      s."slug" AS space_slug,
      p."slug" AS slug
    `;
  }

  /** 只为拼出处链接与悬空块排除，不做可见性判断（检索方就是所有者本人） */
  private sourceJoins() {
    return Prisma.sql`
      LEFT JOIN "posts" p ON k."source_type" = 'post' AND p."id" = k."source_id"
      LEFT JOIN "spaces" s ON s."id" = p."space_id"
      LEFT JOIN "daily_entries" d ON k."source_type" = 'journal' AND d."id" = k."source_id"
      LEFT JOIN "sticky_notes" n ON k."source_type" = 'note' AND n."id" = k."source_id"
    `;
  }

  private commonWhere(userId: string, input: KnowledgeSearchInput) {
    const sourceFilter = input.sources?.length
      ? Prisma.sql`AND k."source_type" IN (${Prisma.join(input.sources)})`
      : Prisma.empty;
    return Prisma.sql`
      k."scope" = ${SCOPE_PERSONAL}
      AND k."user_id" = ${userId}
      ${sourceFilter}
      AND (
        (k."source_type" = 'post' AND p."id" IS NOT NULL AND s."owner_id" = ${userId})
        OR (k."source_type" = 'journal' AND d."id" IS NOT NULL)
        OR (k."source_type" = 'note' AND n."id" IS NOT NULL)
      )
    `;
  }

  private toItem(row: ChunkRow): KnowledgeSearchItemDto {
    return {
      sourceType: row.source_type as KnowledgeSearchItemDto['sourceType'],
      sourceId: row.source_id,
      title: row.title,
      url: row.url ?? '',
      snippet: this.snippetOf(row),
      score: row.score === null ? null : Math.round(row.score * 1000) / 1000,
      day: row.day ?? undefined,
      spaceSlug: row.space_slug ?? undefined,
      slug: row.slug ?? undefined,
    };
  }

  /** 去掉块文本的标题前缀（与 chunkSource 的拼接口径对应），再截片段上限 */
  private snippetOf(row: ChunkRow): string {
    let text = row.content;
    const prefix = `${row.title}\n`;
    if (text.startsWith(prefix)) text = text.slice(prefix.length);
    return text.length > MAX_KNOWLEDGE_SNIPPET_CHARS
      ? `${text.slice(0, MAX_KNOWLEDGE_SNIPPET_CHARS)}…`
      : text;
  }
}
