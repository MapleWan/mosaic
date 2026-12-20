import { describe, expect, it, vi } from 'vitest';
import type { Viewer } from '@maple/shared';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { EmbeddingClientService, EmbeddingOutcome } from '../llm/embedding-client.service.js';
import { KnowledgeSearchService } from './knowledge-search.service.js';

const VIEWER = { authenticated: true, user: { id: 'u1', username: 'tester' } } as unknown as Viewer;

type SqlArg = { strings: readonly string[]; values: readonly unknown[] };

function makeHarness(options: {
  rows?: Array<Record<string, unknown>> | Array<Array<Record<string, unknown>>>;
  outcome: EmbeddingOutcome;
}) {
  const queue = Array.isArray(options.rows?.[0])
    ? [...(options.rows as Array<Array<Record<string, unknown>>>)]
    : [((options.rows ?? []) as Array<Record<string, unknown>>).slice()];
  const queryRaw = vi.fn(async (..._args: unknown[]) => queue.shift() ?? []);
  const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
  const embedTexts = vi.fn(async () => options.outcome);
  const embeddings = { embedTexts } as unknown as EmbeddingClientService;
  return {
    service: new KnowledgeSearchService(prisma, embeddings),
    queryRaw,
    embedTexts,
    /** 取第 n 次 $queryRaw 的 SQL 文本与绑定值（Prisma.sql 产物带 strings/values） */
    sqlAt: (n = 0) => {
      const arg = (queryRaw.mock.calls[n] as unknown[])[0] as SqlArg;
      return { text: arg.strings.join(''), values: arg.values };
    },
  };
}

const POST_ROW = {
  source_type: 'post',
  source_id: 'p1',
  title: '测试文章',
  content: '测试文章\n这是命中片段的内容。',
  score: 0.876543,
  url: '/my-space/posts/test-post',
  day: null,
  space_slug: 'my-space',
  slug: 'test-post',
};

describe('KnowledgeSearchService.searchForAgent：语义路径', () => {
  const ready: EmbeddingOutcome = { status: 'ready', modelId: 'm', vectors: [[0.1, 0.2]] };

  it('走向量排序，score 保留三位小数，snippet 去掉标题前缀', async () => {
    const { service, queryRaw, sqlAt } = makeHarness({ rows: [POST_ROW], outcome: ready });
    const result = await service.searchForAgent(VIEWER, { q: '测试' });
    expect(result.mode).toBe('semantic');
    expect(result.degradedReason).toBeNull();
    expect(result.items[0]).toMatchObject({
      sourceType: 'post',
      sourceId: 'p1',
      score: 0.877,
      snippet: '这是命中片段的内容。',
      spaceSlug: 'my-space',
      slug: 'test-post',
    });
    // 权限铁律：user_id 与 scope 内联在 SQL 里，而不是先查后过滤
    const { text, values } = sqlAt();
    expect(text).toContain('k."user_id" =');
    expect(text).toContain(`k."scope" =`);
    expect(values).toContain('u1');
    expect(values).toContain('personal');
    expect(text).toContain('<=>');
    // 向量必须是单引号字符串字面量：双引号在 PG 里是列标识符（42703 事故回归）
    expect(JSON.stringify((queryRaw.mock.calls[0] as unknown[])[0])).toContain(
      "'[0.1,0.2]'::vector",
    );
  });

  it('语义查询报错时降级关键词，而不是让整个工具失败', async () => {
    const queryRaw = vi
      .fn<(arg: unknown) => Promise<unknown[]>>()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce([POST_ROW]);
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    const embeddings = {
      embedTexts: vi.fn(async () => ({
        status: 'ready',
        modelId: 'm',
        vectors: [[0.1, 0.2]],
      }) as const),
    } as unknown as EmbeddingClientService;
    const service = new KnowledgeSearchService(prisma, embeddings);
    const result = await service.searchForAgent(VIEWER, { q: '测试' });
    expect(result.mode).toBe('keyword');
    expect(result.degradedReason).toContain('语义检索异常');
    expect(result.items).toHaveLength(1);
  });

  it('snippet 超长时按上限截断并加省略号', async () => {
    const long = '长'.repeat(500);
    const { service } = makeHarness({
      rows: [{ ...POST_ROW, content: `测试文章\n${long}` }],
      outcome: ready,
    });
    const result = await service.searchForAgent(VIEWER, { q: '测试' });
    expect(result.items[0]!.snippet).toBe(`${'长'.repeat(400)}…`);
  });

  it('语义命中为空时补一次关键词查询，命中则返回 keyword 结果', async () => {
    const { service, queryRaw } = makeHarness({
      rows: [[], [POST_ROW]],
      outcome: ready,
    });
    const result = await service.searchForAgent(VIEWER, { q: '测试' });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(result.mode).toBe('keyword');
    expect(result.items).toHaveLength(1);
  });

  it('两条路径都空时返回语义的空结果（不误报降级）', async () => {
    const { service } = makeHarness({ rows: [[], []], outcome: ready });
    const result = await service.searchForAgent(VIEWER, { q: '测试' });
    expect(result.mode).toBe('semantic');
    expect(result.items).toHaveLength(0);
  });
});

describe('KnowledgeSearchService.searchForAgent：关键词降级', () => {
  it('无向量配置时走 ILIKE，degradedReason 透传给模型', async () => {
    const { service, sqlAt } = makeHarness({
      rows: [{ ...POST_ROW, score: null }],
      outcome: { status: 'unavailable', reason: '未配置可用的向量模型' },
    });
    const result = await service.searchForAgent(VIEWER, { q: '测试' });
    expect(result.mode).toBe('keyword');
    expect(result.degradedReason).toBe('未配置可用的向量模型');
    expect(result.items[0]!.score).toBeNull();
    const { text, values } = sqlAt();
    expect(text).toContain('ILIKE');
    expect(values).toContain('%测试%');
  });

  it('查询里的 % 与 _ 被转义，不当作通配符', async () => {
    const { service, sqlAt } = makeHarness({
      rows: [],
      outcome: { status: 'failed', message: '上游 503' },
    });
    const result = await service.searchForAgent(VIEWER, { q: '100% 命中_率' });
    expect(result.mode).toBe('keyword');
    expect(result.degradedReason).toContain('上游 503');
    expect(sqlAt().values).toContain('%100\\% 命中\\_率%');
  });

  it('sources 收窄进 SQL 的 IN 列表', async () => {
    const { service, sqlAt } = makeHarness({
      rows: [],
      outcome: { status: 'unavailable', reason: '无配置' },
    });
    await service.searchForAgent(VIEWER, { q: '测试', sources: ['journal', 'note'] });
    const { text, values } = sqlAt();
    expect(text).toContain('IN (');
    expect(values).toContain('journal');
    expect(values).toContain('note');
  });
});
