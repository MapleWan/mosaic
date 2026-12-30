import { describe, expect, it } from 'vitest';
import type { Viewer } from '@maple/shared';
import {
  toPostDetailDto,
  toPostListItemDto,
  toPostNeighborDto,
  type PostDetailRecord,
  type PostListRecord,
  type PostNeighborRecord,
} from './post.mapper.js';

const CREATED_AT = new Date('2026-01-02T03:04:05.000Z');
const UPDATED_AT = new Date('2026-02-03T04:05:06.000Z');

const OWNER: Viewer = {
  authenticated: true,
  user: { id: 'user_1', username: 'maple' },
  canEdit: true,
};
const ANONYMOUS: Viewer = { authenticated: false, canEdit: false };

function makePostListRecord(overrides: Partial<PostListRecord> = {}): PostListRecord {
  return {
    id: 'post_1',
    slug: 'hello-world',
    title: 'Hello World',
    summary: '摘要',
    visibility: 'public',
    status: 'published',
    seriesOrder: null,
    publishedAt: CREATED_AT,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    space: {
      icon: null,
      slug: 'tech',
      name: '技术',
      visibility: 'public',
      ownerId: 'user_1',
      owner: { username: 'maple', displayName: '阿枫' },
    },
    series: null,
    coverImage: null,
    postTags: [],
    ...overrides,
  };
}

describe('toPostListItemDto', () => {
  it('public + published 原样映射，时间转 ISO', () => {
    const dto = toPostListItemDto(makePostListRecord(), OWNER);

    expect(dto.visibility).toBe('public');
    expect(dto.status).toBe('published');
    expect(dto.publishedAt).toBe(CREATED_AT.toISOString());
    expect(dto.createdAt).toBe(CREATED_AT.toISOString());
    expect(dto.updatedAt).toBe(UPDATED_AT.toISOString());
    expect(dto.spaceSlug).toBe('tech');
    expect(dto.spaceName).toBe('技术');
    expect(dto.spaceIcon).toBeNull();
  });

  it('canManage 按 owner 归属计算；includeAuthor 才输出作者', () => {
    expect(toPostListItemDto(makePostListRecord(), OWNER).canManage).toBe(true);
    expect(toPostListItemDto(makePostListRecord(), ANONYMOUS).canManage).toBe(false);

    const feed = toPostListItemDto(makePostListRecord(), ANONYMOUS, { includeAuthor: true });
    expect(feed.authorUsername).toBe('maple');
    expect(feed.authorDisplayName).toBe('阿枫');
    // 空间内列表不带作者
    expect(toPostListItemDto(makePostListRecord(), ANONYMOUS).authorUsername).toBeUndefined();
  });

  it('private + draft 保留真实值，草稿的 publishedAt 为 null', () => {
    const dto = toPostListItemDto(
      makePostListRecord({ visibility: 'private', status: 'draft', publishedAt: null }),
      OWNER,
    );

    expect(dto.visibility).toBe('private');
    expect(dto.status).toBe('draft');
    expect(dto.publishedAt).toBeNull();
  });

  it('标签去重并稳定排序', () => {
    const dto = toPostListItemDto(
      makePostListRecord({
        postTags: [{ tag: { name: 'beta' } }, { tag: { name: 'alpha' } }, { tag: { name: 'beta' } }],
      }),
      OWNER,
    );

    expect(dto.tags).toEqual(['alpha', 'beta']);
  });

  it('系列与封面摘要按契约输出；为空时为 null', () => {
    const withRelations = toPostListItemDto(
      makePostListRecord({
        series: { slug: 'series-a', name: '系列 A' },
        seriesOrder: 3,
        coverImage: { id: 'img_1', width: 1200, height: 630 },
      }),
      OWNER,
    );
    expect(withRelations.series).toEqual({ slug: 'series-a', name: '系列 A', order: 3 });
    expect(withRelations.coverImage).toEqual({ id: 'img_1', width: 1200, height: 630 });

    const empty = toPostListItemDto(makePostListRecord(), OWNER);
    expect(empty.series).toBeNull();
    expect(empty.coverImage).toBeNull();
  });
});

describe('toPostNeighborDto', () => {
  it('只保留 id / slug / title', () => {
    const neighbor: PostNeighborRecord = { id: 'post_2', slug: 'next-post', title: '下一篇' };
    expect(toPostNeighborDto(neighbor)).toEqual({
      id: 'post_2',
      slug: 'next-post',
      title: '下一篇',
    });
  });

  it('缺省返回 null', () => {
    expect(toPostNeighborDto(null)).toBeNull();
    expect(toPostNeighborDto(undefined)).toBeNull();
  });
});

describe('toPostDetailDto', () => {
  it('在列表字段基础上附加正文与上下篇', () => {
    const record: PostDetailRecord = {
      ...makePostListRecord(),
      contentMd: '# 正文',
      spaceId: 'space_1',
      seriesId: null,
      viewCount: 12,
    };
    const dto = toPostDetailDto(
      record,
      OWNER,
      { id: 'post_0', slug: 'prev-post', title: '上一篇' },
      null,
    );

    expect(dto.contentMd).toBe('# 正文');
    expect(dto.prev).toEqual({ id: 'post_0', slug: 'prev-post', title: '上一篇' });
    expect(dto.next).toBeNull();
    expect(dto.visibility).toBe('public');
    expect(dto.status).toBe('published');
    expect(dto.viewCount).toBe(12);
  });
});
