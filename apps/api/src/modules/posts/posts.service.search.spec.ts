import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { MAX_POST_SEARCH_ITEMS, type Viewer } from '@maple/shared';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { PostAccessService } from '../../common/visibility/post-access.service.js';
import type { SpaceAccessService } from '../../common/visibility/space-access.service.js';
import type { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import type { SearchIndexService } from '../search/search-index.service.js';
import type { SpacesService } from '../spaces/spaces.service.js';
import { PostsService } from './posts.service.js';

/**
 * 智能体按标题找文章（posts.search 的服务层）。
 *
 * 钉住两件事：
 * - 归属条件不能被 spaceSlug 分支覆盖：`space: { ownerId }` 与 `space: { slug }` 同名嵌套键，
 *   一旦从 AND 退回对象展开，用户就能搜到别人空间里的文章（然后 posts.read 一律 404）；
 * - 回给模型的必须是能拿来定位的字段：id / slug / spaceSlug + excerpt，
 *   excerpt 优先用作者写的摘要，没有才从正文剥掉 Markdown 取开头。
 */

const VIEWER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-1', username: 'admin' },
};

const ANON_VIEWER: Viewer = { authenticated: false, canEdit: false };

interface FakeRow {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  visibility: 'public' | 'private';
  summary: string;
  contentMd: string;
  updatedAt: Date;
  publishedAt: Date | null;
  space: { slug: string };
}

const WITH_SUMMARY: FakeRow = {
  id: 'post-1',
  title: 'zhparser 分词踩坑',
  slug: 'zhparser-notes',
  status: 'published',
  visibility: 'public',
  summary: '记录 zhparser 在 PostgreSQL 里的分词配置。',
  contentMd: '# 正文开头\n\n这段不该被当成 excerpt。',
  updatedAt: new Date('2026-12-10T10:00:00.000Z'),
  publishedAt: new Date('2026-12-01T10:00:00.000Z'),
  space: { slug: 'my-space' },
};

const WITHOUT_SUMMARY: FakeRow = {
  id: 'post-2',
  title: '一篇没写摘要的旧文',
  slug: 'no-summary',
  status: 'draft',
  visibility: 'private',
  summary: '',
  contentMd: '## 小标题\n\n' + '正文内容。'.repeat(80),
  updatedAt: new Date('2026-11-20T10:00:00.000Z'),
  publishedAt: null,
  space: { slug: 'my-space' },
};

function createHarness(options: { rows?: FakeRow[]; total?: number } = {}) {
  const rows = options.rows ?? [WITH_SUMMARY, WITHOUT_SUMMARY];

  const count = vi.fn(async (_args: { where: unknown }) => options.total ?? rows.length);
  const findMany = vi.fn(
    async (_args: { where: unknown; select: unknown; orderBy: unknown; take: number }) => rows,
  );
  const prisma = {
    post: { count, findMany },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };

  const service = new PostsService(
    prisma as unknown as PrismaService,
    {} as unknown as SpacesService,
    {} as unknown as PostAccessService,
    {} as unknown as SpaceAccessService,
    {} as unknown as SearchIndexService,
    {} as unknown as KnowledgeIndexService,
  );

  /** count 与 findMany 必须拿到同一份 where，否则 total 与列表就不是一个口径 */
  const whereOf = (mock: typeof count) =>
    mock.mock.calls[0]?.[0].where as { AND: Record<string, unknown>[] };

  return { service, count, findMany, whereOf };
}

describe('PostsService.searchForAgent：归属与入参', () => {
  it('未登录 401，不查库', async () => {
    const { service, count } = createHarness();

    await expect(service.searchForAgent(ANON_VIEWER, { q: 'zhparser' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(count).not.toHaveBeenCalled();
  });

  it('关键词全是空白时 400', async () => {
    const { service } = createHarness();

    await expect(service.searchForAgent(VIEWER, { q: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('空间归属与空间 slug 两条条件各占一条 AND，不互相覆盖', async () => {
    const harness = createHarness();

    await harness.service.searchForAgent(VIEWER, { q: 'zhparser', spaceSlug: ' my-space ' });

    const clauses = harness.whereOf(harness.count).AND;
    expect(clauses).toContainEqual({ space: { ownerId: 'user-1' } });
    expect(clauses).toContainEqual({ space: { slug: 'my-space' } });
    expect(clauses.filter((clause) => 'space' in clause)).toHaveLength(2);
  });

  it('limit 超过上限被夹到上限，省略时同样按上限取', async () => {
    const harness = createHarness();

    await harness.service.searchForAgent(VIEWER, { q: 'zhparser', limit: 999 });
    await harness.service.searchForAgent(VIEWER, { q: 'zhparser' });

    const takes = harness.findMany.mock.calls.map(([args]) => args.take);
    expect(takes).toEqual([MAX_POST_SEARCH_ITEMS, MAX_POST_SEARCH_ITEMS]);
  });

  it('关键词两侧空白被 trim 后再匹配，回包里的 query 也是 trim 后的', async () => {
    const harness = createHarness();

    const dto = await harness.service.searchForAgent(VIEWER, { q: '  zhparser  ' });

    expect(dto.query).toBe('zhparser');
    const keywordClause = harness.whereOf(harness.count).AND.at(-1) as {
      OR: { title?: { contains: string }; summary?: { contains: string } }[];
    };
    // title 与 summary 是 OR 里的两个独立分支，两边都拿到 trim 后的关键词
    const contains = keywordClause.OR.flatMap((clause) => [
      clause.title?.contains,
      clause.summary?.contains,
    ]).filter((value): value is string => value !== undefined);
    expect(contains).toEqual(['zhparser', 'zhparser']);
  });
});

describe('PostsService.searchForAgent：返回给模型的候选', () => {
  it('有摘要时用摘要当 excerpt，不回正文', async () => {
    const { service } = createHarness({ rows: [WITH_SUMMARY] });

    const dto = await service.searchForAgent(VIEWER, { q: 'zhparser' });

    expect(dto.items).toHaveLength(1);
    expect(dto.items[0]).toMatchObject({
      id: 'post-1',
      title: 'zhparser 分词踩坑',
      slug: 'zhparser-notes',
      spaceSlug: 'my-space',
      status: 'published',
      visibility: 'public',
    });
    expect(dto.items[0].excerpt).toBe(WITH_SUMMARY.summary);
    expect(dto.items[0]).not.toHaveProperty('contentMd');
  });

  it('没摘要时 excerpt 从正文开头取，剥掉 Markdown 并截到 160 字', async () => {
    const { service } = createHarness({ rows: [WITHOUT_SUMMARY] });

    const dto = await service.searchForAgent(VIEWER, { q: '旧文' });

    const excerpt = dto.items[0].excerpt;
    expect(excerpt.startsWith('小标题')).toBe(true);
    expect(excerpt).not.toContain('#');
    expect(excerpt.length).toBe(161); // 160 字正文 + 省略号
    expect(excerpt.endsWith('…')).toBe(true);
  });

  it('total 来自 count，可以大于返回的条数', async () => {
    const { service } = createHarness({ rows: [WITH_SUMMARY], total: 42 });

    const dto = await service.searchForAgent(VIEWER, { q: 'zhparser' });

    expect(dto.total).toBe(42);
    expect(dto.items).toHaveLength(1);
  });

  it('空结果回空数组，不抛错——「没搜到」是模型要能区分于失败的事实', async () => {
    const { service } = createHarness({ rows: [], total: 0 });

    const dto = await service.searchForAgent(VIEWER, { q: '不存在的标题' });

    expect(dto).toMatchObject({ query: '不存在的标题', total: 0, items: [] });
  });
});
