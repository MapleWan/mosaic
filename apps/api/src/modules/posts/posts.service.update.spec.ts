import { describe, expect, it, vi } from 'vitest';
import { UpdatePostInputSchema, type UpdatePostInput, type Viewer } from '@maple/shared';
import type { ZodType } from 'zod';
import { markProvidedFields, selectProvidedFields } from '../../common/patch/provided-fields.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { PostAccessService } from '../../common/visibility/post-access.service.js';
import type { SpaceAccessService } from '../../common/visibility/space-access.service.js';
import type { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import type { SearchIndexService } from '../search/search-index.service.js';
import type { SpacesService } from '../spaces/spaces.service.js';
import { PostsService } from './posts.service.js';

/**
 * 服务层回归（数据丢失级缺陷）：PATCH /posts/:id 只提交少量字段时，
 * 正文必须保持原样。覆盖三条命令：仅 status（发布 / 撤回）、仅 visibility、仅 title，
 * 以及「显式提交正文」的正向路径。
 *
 * 用内存假 Prisma（不使用数据库、不依赖外部服务），读回值即真实写库值。
 */

const VIEWER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-1', username: 'admin' },
};

/** 原文 ≥1000 字符，任何截断都会让断言失败 */
const ORIGINAL_CONTENT = `# 原正文\n\n${'这一段正文不允许被 PATCH 清空。'.repeat(80)}`;

/** 模拟真实链路：ZodValidationPipe 解析 + 记录请求体真实键集 */
function throughPipe<T>(schema: ZodType<T>, body: unknown): T {
  return markProvidedFields(schema.parse(body), body);
}

interface FakePostRow {
  id: string;
  spaceId: string;
  slug: string;
  title: string;
  summary: string;
  contentMd: string;
  visibility: 'public' | 'private';
  status: 'draft' | 'published';
  seriesId: string | null;
  seriesOrder: number | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  space: {
    slug: string;
    name: string;
    visibility: 'public' | 'private';
    ownerId: string;
    owner: { username: string; displayName: string };
  };
  series: { slug: string; name: string } | null;
  coverImage: { id: string; width: number; height: number } | null;
  postTags: { tag: { name: string } }[];
}

function createHarness(
  options: { contentMd?: string; visibility?: 'public' | 'private' } = {},
) {
  const createdAt = new Date('2026-01-01T00:00:00.000Z');
  let row: FakePostRow = {
    id: 'post-1',
    spaceId: 'space-1',
    slug: 'fix3-post',
    title: '原标题',
    summary: '原摘要',
    contentMd: options.contentMd ?? ORIGINAL_CONTENT,
    visibility: options.visibility ?? 'private',
    status: 'draft',
    seriesId: null,
    seriesOrder: null,
    publishedAt: null,
    createdAt,
    updatedAt: createdAt,
    space: {
      slug: 'fix3-space',
      name: 'fix3 空间',
      visibility: 'public',
      // 归属与 VIEWER.user.id 对齐，让 assertWritable 在假对象上放行
      ownerId: 'user-1',
      owner: { username: 'admin', displayName: '管理员' },
    },
    series: null,
    coverImage: null,
    postTags: [],
  };

  const update = vi.fn(
    async (args: { where: { id: string }; data: Record<string, unknown> }) => {
      // 模拟 Prisma：把 data 合并进行，未出现在 data 里的列保持原值
      row = Object.assign({}, row, args.data, {
        updatedAt: new Date(row.updatedAt.getTime() + 1000),
      }) as FakePostRow;
      return row;
    },
  );

  const prisma = {
    post: {
      findUnique: vi.fn(async () => row),
      findFirst: vi.fn(async () => null),
      update,
    },
    $transaction: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(prisma)),
  };

  const service = new PostsService(
    prisma as unknown as PrismaService,
    {} as unknown as SpacesService,
    {
      assertReadable: () => undefined,
      assertWritable: () => undefined,
      // 详情回读时的相邻文章查询只需一个 where 片段，假 Prisma 对 findFirst 一律返回 null
      whereFor: () => ({}),
    } as unknown as PostAccessService,
    {
      assertWritable: () => undefined,
    } as unknown as SpaceAccessService,
    { refresh: async () => undefined } as unknown as SearchIndexService,
    {
      schedule: () => undefined,
      removeSource: async () => undefined,
    } as unknown as KnowledgeIndexService,
  );

  return { service, update, row: () => row };
}

describe('PostsService.update：PATCH 只写显式提供的字段', () => {
  it('用例数据满足 ≥1000 字符正文的前提', () => {
    expect(ORIGINAL_CONTENT.length).toBeGreaterThanOrEqual(1000);
  });

  it('仅 { status: "published" } 时正文 / 可见性 / 标题都不变', async () => {
    const harness = createHarness();
    const input = throughPipe(UpdatePostInputSchema, { status: 'published' });

    const dto = await harness.service.update('post-1', input, VIEWER);

    expect(harness.update).toHaveBeenCalledTimes(1);
    const data = harness.update.mock.calls[0][0].data;
    expect(Object.keys(data).sort()).toEqual(['publishedAt', 'status']);
    expect(dto.contentMd).toBe(ORIGINAL_CONTENT);
    expect(harness.row().contentMd).toBe(ORIGINAL_CONTENT);
    expect(harness.row().visibility).toBe('private');
    expect(harness.row().title).toBe('原标题');
    expect(harness.row().status).toBe('published');
  });

  it('仅 { status: "draft" }（撤回草稿）时正文同样不变', async () => {
    const harness = createHarness();
    const input = throughPipe(UpdatePostInputSchema, { status: 'draft' });

    await harness.service.update('post-1', input, VIEWER);

    const data = harness.update.mock.calls[0][0].data;
    expect(Object.keys(data).sort()).toEqual(['publishedAt', 'status']);
    expect(harness.row().contentMd).toBe(ORIGINAL_CONTENT);
    expect(harness.row().status).toBe('draft');
  });

  it('仅 { visibility: "public" } 时正文与标题不变', async () => {
    const harness = createHarness();
    const input = throughPipe(UpdatePostInputSchema, { visibility: 'public' });

    await harness.service.update('post-1', input, VIEWER);

    const data = harness.update.mock.calls[0][0].data;
    expect(Object.keys(data)).toEqual(['visibility']);
    expect(harness.row().visibility).toBe('public');
    expect(harness.row().contentMd).toBe(ORIGINAL_CONTENT);
    expect(harness.row().title).toBe('原标题');
    expect(harness.row().status).toBe('draft');
  });

  it('仅 { title } 时正文 / 可见性 / 状态都不变', async () => {
    const harness = createHarness();
    const input = throughPipe(UpdatePostInputSchema, { title: '新标题' });

    await harness.service.update('post-1', input, VIEWER);

    const data = harness.update.mock.calls[0][0].data;
    expect(Object.keys(data)).toEqual(['title']);
    expect(harness.row().title).toBe('新标题');
    expect(harness.row().contentMd).toBe(ORIGINAL_CONTENT);
    expect(harness.row().visibility).toBe('private');
    expect(harness.row().status).toBe('draft');
  });

  it('显式 { contentMd: "new" } 时正文正常更新', async () => {
    const harness = createHarness();
    const input = throughPipe(UpdatePostInputSchema, { contentMd: 'new' });

    const dto = await harness.service.update('post-1', input, VIEWER);

    expect(harness.update.mock.calls[0][0].data).toMatchObject({ contentMd: 'new' });
    expect(harness.row().contentMd).toBe('new');
    expect(dto.contentMd).toBe('new');
  });

  it('显式 { contentMd: "" } 时是「有意清空」，允许写库', async () => {
    const harness = createHarness();
    const input = throughPipe(UpdatePostInputSchema, { contentMd: '' });

    await harness.service.update('post-1', input, VIEWER);

    expect(harness.update.mock.calls[0][0].data).toMatchObject({ contentMd: '' });
    expect(harness.row().contentMd).toBe('');
  });

  it('即使入参 schema 被改回带默认值，也只写请求体真实出现的键', async () => {
    const harness = createHarness({ visibility: 'public' });
    // 模拟 schema 回归：parse 结果里被注入 contentMd: '' 与 visibility: 'private'
    const leaky = throughPipe(UpdatePostInputSchema.extend({
      contentMd: UpdatePostInputSchema.shape.contentMd.default(''),
      visibility: UpdatePostInputSchema.shape.visibility.default('private'),
    }), { status: 'published' });

    const dto = await harness.service.update('post-1', leaky as UpdatePostInput, VIEWER);

    const data = harness.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('contentMd');
    expect(data).not.toHaveProperty('visibility');
    expect(dto.contentMd).toBe(ORIGINAL_CONTENT);
    expect(harness.row().contentMd).toBe(ORIGINAL_CONTENT);
    expect(harness.row().visibility).toBe('public');
  });
});

describe('selectProvidedFields：未提供与显式空值的分界', () => {
  it('undefined 视为未提供，空串 / 0 / false 视为已提供', () => {
    const selected = selectProvidedFields<{
      contentMd?: string;
      seriesOrder?: number;
      status?: 'draft' | 'published';
      title?: string;
    }>({ contentMd: '', seriesOrder: 0, status: undefined });

    expect(Object.keys(selected).sort()).toEqual(['contentMd', 'seriesOrder']);
    expect(selected.contentMd).toBe('');
    expect(selected.seriesOrder).toBe(0);
    expect(selected).not.toHaveProperty('status');
  });

  it('与请求体真实键集取交集，剥离被注入的默认值', () => {
    const parsed = throughPipe(UpdatePostInputSchema, { status: 'published' });
    const injected = markProvidedFields({ ...parsed, contentMd: '' }, { status: 'published' });

    expect(Object.keys(selectProvidedFields(injected))).toEqual(['status']);
  });
});
