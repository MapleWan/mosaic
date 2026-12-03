import { Injectable, Logger } from '@nestjs/common';
import type { SearchResult, SearchResultItem, Viewer } from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { renderHighlight, HEADLINE_SOURCE_SQL } from './search-highlight.util.js';

/** LIMIT 固定 20，前端搜索页不分页（契约里也没有 page 字段） */
export const SEARCH_LIMIT = 20;

/** ts_headline 的哨兵与片段参数：哨兵在 JS 侧换成 <mark>，绝不直接输出 HTML */
const TS_HEADLINE_OPTIONS =
  'StartSel=⟦H⟧,StopSel=⟦/H⟧,MaxFragments=2,MinWords=1,MaxWords=24';

interface SearchRow {
  id: string;
  title: string;
  slug: string;
  space_slug: string;
  space_name: string;
  /** 已在 SQL 侧格式化为 UTC ISO 串，避免 timestamp 无时区列被驱动按本地时区解析 */
  published_at_iso: string | null;
  headline: string | null;
}

interface SearchCountRow {
  total: number;
}

/**
 * 全文搜索。
 *
 * 实现要点：
 * - 一条 $queryRaw 完成 join spaces + 匹配 + 排序 + 截断，别名与 DTO 对齐；
 * - 可见性条件**内联**在 SQL 里：匿名只看 published + public + 空间 public；
 *   登录用户额外命中自己 owner 的空间（含草稿/私密）；
 *   这是 PostAccessService.whereFor 的 SQL 等价物；
 * - 匹配 = search_vector @@ websearch_to_tsquery('public.chinese', q)
 *   OR 标题 ILIKE 兜底（zhparser 切错词时仍能命中）；
 * - 排序 = 标题命中优先 → ts_rank_cd 降序 → published_at 降序；
 * - 标签不单独 join：SearchIndexService 已把标签名并入 B 权重，
 *   再用 post_tags 聚合只会放大行数、拖慢查询。
 */
@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(private readonly prisma: PrismaService) {}

  async search(
    rawQuery: string,
    spaceSlug: string | undefined,
    viewer: Viewer,
  ): Promise<SearchResult> {
    const q = rawQuery.trim();
    const startedAt = performance.now();
    const pattern = `%${escapeLikePattern(q)}%`;

    const conditions: Prisma.Sql[] = [
      Prisma.sql`(p.search_vector @@ q.tsquery OR p.title ILIKE q.pattern)`,
    ];
    if (viewer.user) {
      // 与 PostAccessService.whereFor 同口径：公开三条件 OR 自己的空间
      conditions.push(
        Prisma.sql`(p.status = 'published' AND p.visibility = 'public' AND s.visibility = 'public') OR s.owner_id = ${viewer.user.id}`,
      );
    } else {
      conditions.push(
        Prisma.sql`p.status = 'published' AND p.visibility = 'public' AND s.visibility = 'public'`,
      );
    }
    if (spaceSlug) {
      conditions.push(Prisma.sql`s.slug = ${spaceSlug}`);
    }
    const where = Prisma.join(conditions, ' AND ');

    // CTE 只算一次 tsquery / ILIKE pattern，避免在 WHERE 与 SELECT 里重复求值
    const cte = Prisma.sql`
      WITH q AS (
        SELECT
          websearch_to_tsquery('public.chinese', ${q}) AS tsquery,
          ${pattern}::text AS pattern
      )`;

    const [rows, counts] = await Promise.all([
      this.prisma.$queryRaw<SearchRow[]>(Prisma.sql`
        ${cte}
        SELECT
          p.id,
          p.title,
          p.slug,
          s.slug AS space_slug,
          s.name AS space_name,
          to_char(p.published_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS published_at_iso,
          ts_headline(
            'public.chinese',
            ${Prisma.raw(HEADLINE_SOURCE_SQL)},
            q.tsquery,
            ${TS_HEADLINE_OPTIONS}
          ) AS headline
        FROM posts p
        JOIN spaces s ON s.id = p.space_id
        CROSS JOIN q
        WHERE ${where}
        ORDER BY
          (p.title ILIKE q.pattern) DESC,
          ts_rank_cd(p.search_vector, q.tsquery) DESC,
          p.published_at DESC NULLS LAST
        LIMIT ${SEARCH_LIMIT}
      `),
      this.prisma.$queryRaw<SearchCountRow[]>(Prisma.sql`
        ${cte}
        SELECT count(*)::int AS total
        FROM posts p
        JOIN spaces s ON s.id = p.space_id
        CROSS JOIN q
        WHERE ${where}
      `),
    ]);

    const items: SearchResultItem[] = rows.map((row) => ({
      id: row.id,
      title: row.title,
      spaceSlug: row.space_slug,
      spaceName: row.space_name,
      url: `/${row.space_slug}/posts/${row.slug}`,
      highlight: renderHighlight(row.headline, row.title),
      publishedAt: row.published_at_iso,
    }));

    const tookMs = Math.round((performance.now() - startedAt) * 100) / 100;
    if (tookMs > 300) {
      this.logger.warn(`搜索耗时 ${tookMs}ms 超过 300ms 目标：q=${q.slice(0, 50)}`);
    }

    return {
      items,
      total: counts[0]?.total ?? items.length,
      tookMs,
    };
  }
}

/**
 * ILIKE 的转义：`\` `%` `_` 都按字面量处理。
 * 注意 pattern 最终由参数传入，这里只处理通配符语义，不承担注入防护。
 */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
