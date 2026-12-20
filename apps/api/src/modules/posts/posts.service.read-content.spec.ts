import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { MAX_AGENT_POST_CONTENT_CHARS, type Viewer } from '@maple/shared';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { PostAccessService } from '../../common/visibility/post-access.service.js';
import type { SpaceAccessService } from '../../common/visibility/space-access.service.js';
import type { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import type { SearchIndexService } from '../search/search-index.service.js';
import type { SpacesService } from '../spaces/spaces.service.js';
import { PostsService } from './posts.service.js';

/**
 * 智能体深读单篇文章的正文（posts.read 的服务层）。
 *
 * 钉住三件事：
 * - 归属只能靠 `space.ownerId` 收窄，且不能被 postId / slug 分支覆盖掉
 *   （Prisma 里同名键的对象展开会整体替换前一个条件，越权就是这么漏出去的）；
 * - 窗口切片与游标：nextFrom 必须精确等于下一次该传的 from，读到末尾才是 null；
 * - 别人的文章与不存在的文章同样是 404，不区分「有但你不配」。
 */

const VIEWER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-1', username: 'admin' },
};

const ANON_VIEWER: Viewer = { authenticated: false, canEdit: false };

/** 接近一万字：足够走完 4000 / 8000 两个窗口边界，又不至于让测试本身变大文本块 */
const CONTENT = Array.from({ length: 100 }, (_, index) => `${index}${'-'.repeat(98)}`).join('');

interface FakePostRow {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  visibility: 'public' | 'private';
  summary: string;
  contentMd: string;
  updatedAt: Date;
  publishedAt: Date | null;
  space: { slug: string; ownerId: string };
}

function createHarness(options: { row?: FakePostRow | null } = {}) {
  const row: FakePostRow | null =
    options.row === undefined
      ? {
          id: 'post-1',
          title: '原标题',
          slug: 'deep-read',
          status: 'published',
          visibility: 'private',
          summary: '原摘要',
          contentMd: CONTENT,
          updatedAt: new Date('2026-12-12T10:00:00.000Z'),
          publishedAt: new Date('2026-12-12T09:00:00.000Z'),
          space: { slug: 'my-space', ownerId: 'user-1' },
        }
      : options.row;

  const findFirst = vi.fn(async (_args: { where: unknown; select: unknown }) => row);
  const prisma = { post: { findFirst } };

  const service = new PostsService(
    prisma as unknown as PrismaService,
    {} as unknown as SpacesService,
    {} as unknown as PostAccessService,
    {} as unknown as SpaceAccessService,
    {} as unknown as SearchIndexService,
    {} as unknown as KnowledgeIndexService,
  );

  /** 假 Prisma 不做 where 求值，这里只取最后一个调用的条件对象 */
  const lastWhere = () => {
    const call = findFirst.mock.calls[findFirst.mock.calls.length - 1];
    return (call?.[0] as { where: { AND: Record<string, unknown>[] } }).where;
  };

  return { service, findFirst, lastWhere };
}

describe('PostsService.readContent：归属收窄', () => {
  it('未登录直接 401，不查库', async () => {
    const { service, findFirst } = createHarness();

    await expect(service.readContent(ANON_VIEWER, { postId: 'post-1' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('postId 与 spaceSlug + slug 都没给时 400', async () => {
    const { service } = createHarness();

    await expect(service.readContent(VIEWER, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('用 postId 定位时，space.ownerId 条件仍在 AND 里（不被展开覆盖）', async () => {
    const { service, lastWhere } = createHarness();

    await service.readContent(VIEWER, { postId: 'post-1' });

    const clauses = lastWhere().AND;
    expect(clauses).toContainEqual({ space: { ownerId: 'user-1' } });
    expect(clauses).toContainEqual({ id: 'post-1' });
    // 只有一条 space 条件：出现两条说明归属过滤被 slug 条件整体替换了
    expect(clauses.filter((clause) => 'space' in clause)).toHaveLength(1);
  });

  it('用 spaceSlug + slug 定位时同样带归属条件', async () => {
    const { service, lastWhere } = createHarness();

    await service.readContent(VIEWER, { spaceSlug: 'my-space', slug: 'deep-read' });

    const clauses = lastWhere().AND;
    expect(clauses).toContainEqual({ space: { ownerId: 'user-1' } });
    expect(clauses).toContainEqual({ space: { slug: 'my-space' }, slug: 'deep-read' });
  });

  it('别人的文章与不存在的文章都是 404，不给 403', async () => {
    const { service } = createHarness({ row: null });

    await expect(service.readContent(VIEWER, { postId: 'post-x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('PostsService.readContent：字符窗口与游标', () => {
  it('默认窗口 4000 字，nextFrom 指向下一段', async () => {
    const { service } = createHarness();

    const dto = await service.readContent(VIEWER, { postId: 'post-1' });

    expect(dto.content).toBe(CONTENT.slice(0, 4_000));
    expect(dto.totalChars).toBe(CONTENT.length);
    expect(dto.from).toBe(0);
    expect(dto.nextFrom).toBe(4_000);
  });

  it('带上 from 继续读，读到末尾时 nextFrom 为 null', async () => {
    const { service } = createHarness();

    const second = await service.readContent(VIEWER, { postId: 'post-1' }, { from: 4_000 });
    expect(second.from).toBe(4_000);
    expect(second.content).toBe(CONTENT.slice(4_000, 8_000));
    expect(second.nextFrom).toBe(8_000);

    const last = await service.readContent(VIEWER, { postId: 'post-1' }, { from: 8_000 });
    expect(last.content).toBe(CONTENT.slice(8_000));
    expect(last.nextFrom).toBeNull();
  });

  it('maxChars 超过上限时被夹到上限，不会一次吐完整篇', async () => {
    const { service } = createHarness();

    const dto = await service.readContent(
      VIEWER,
      { postId: 'post-1' },
      { maxChars: CONTENT.length * 2 },
    );

    expect(dto.content.length).toBe(MAX_AGENT_POST_CONTENT_CHARS);
    expect(dto.nextFrom).not.toBeNull();
  });

  it('from 落在正文之外时回空片段并收尾，而不是把下标越界抛出去', async () => {
    const { service } = createHarness();

    const dto = await service.readContent(VIEWER, { postId: 'post-1' }, { from: CONTENT.length + 10 });

    expect(dto.content).toBe('');
    expect(dto.from).toBe(CONTENT.length);
    expect(dto.nextFrom).toBeNull();
  });

  it('回的是 Markdown 原文与文章元信息，不是渲染后的内容', async () => {
    const { service } = createHarness();

    const dto = await service.readContent(VIEWER, { postId: 'post-1' }, { maxChars: 20 });

    expect(dto.title).toBe('原标题');
    expect(dto.spaceSlug).toBe('my-space');
    expect(dto.slug).toBe('deep-read');
    expect(dto.summary).toBe('原摘要');
    expect(dto.status).toBe('published');
    expect(dto.visibility).toBe('private');
    expect(dto.publishedAt).toBe('2026-12-12T09:00:00.000Z');
    expect(dto.content).toBe(CONTENT.slice(0, 20));
  });
});
