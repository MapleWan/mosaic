import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import type { Viewer } from '@maple/shared';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { ImagesService } from '../images/images.service.js';
import { SpaceArchiveService } from './space-archive.service.js';
import { SpacesController } from './spaces.controller.js';
import { SpaceAccessService } from '../../common/visibility/space-access.service.js';
import { parseMarkdownFile } from '../import/frontmatter.util.js';

const owner: Viewer = { authenticated: true, canEdit: true, user: { id: 'u', username: 'owner' } };
const post = {
  title: '../同名\\文章: "你好"',
  slug: 'hello',
  summary: '第一行\n---\n第二行',
  contentMd: '# 正文\n![图片](/api/images/abc)',
  status: 'published',
  visibility: 'private',
  publishedAt: new Date('2026-01-01T18:00:00Z'),
  postTags: [{ tag: { name: '标签' } }],
  series: { name: '系列' },
  seriesOrder: 3,
  coverImageId: 'abc',
};

function setup(rows: unknown[] = []) {
  const findMany = vi.fn(async () => rows);
  const prisma = {
    space: { findUnique: async () => ({ id: 's', ownerId: 'u', visibility: 'public' }) },
    post: { findMany },
  };
  const storage = { putObject: vi.fn(async () => {}), deleteObject: vi.fn(async () => {}) };
  const images = new ImagesService(prisma as never, storage as never);
  const read = vi.spyOn(images, 'read').mockImplementation(async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer();
    return { contentType: 'image/png', body: Readable.from(png), contentLength: png.length, etag: '', cacheControl: '' };
  });
  const spaces = { create: vi.fn(async () => ({ id: 'new' })) };
  const imports = { insertDraft: vi.fn().mockResolvedValue({ id: 'draft' }), indexCreated: vi.fn() };
  const tx = { image: { create: vi.fn(async () => ({ id: 'copied' })) } };
  const db = { ...prisma, $transaction: (fn: (client: typeof tx) => unknown) => fn(tx) };
  const service = new SpaceArchiveService(db as never, new SpaceAccessService(), images,
    spaces as never, imports as never);
  return { service, findMany, storage, read, spaces, imports, tx };
}

describe('空间文章导出', () => {
  it('公开空间也仅允许所有者导出', async () => {
    const { service, findMany } = setup();
    await expect(service.exportPosts('s', {
      ...owner, user: { id: 'other', username: 'reader' },
    })).rejects.toMatchObject({ status: 404 });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('空空间给出提示', async () => {
    await expect(setup().service.exportPosts('s', owner)).rejects.toThrow('还没有文章');
  });

  it('限定空间并保留同名草稿、私密文章、原文和导入所需的元数据', async () => {
    const { service, findMany } = setup([post, { ...post, status: 'draft', publishedAt: null }]);
    const files = unzipSync(await service.exportPosts('s', owner));
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { spaceId: 's', space: { ownerId: 'u' } },
    }));
    const names = Object.keys(files).filter(name => name.endsWith('.md'));
    expect(names).toHaveLength(2);
    for (const name of names) {
      expect(name).not.toMatch(/[\\/:"]/);
      expect(name.endsWith('.md')).toBe(true);
    }
    const raw = strFromU8(files[names[0]]);
    expect(raw).toContain('visibility: "private"');
    expect(parseMarkdownFile(names[0], raw)).toMatchObject({
      title: post.title, slug: post.slug, summary: post.summary, contentMd: post.contentMd.replace('/api/images/abc', './images/abc.png'),
      date: '2026-01-02', tags: ['标签'], series: '系列',
    });
    expect(strFromU8(files[names[1]])).toContain('status: "draft"');
  });
});

const input = { name: '新空间', visibility: 'private' } as const;

describe('仅在新建空间时还原 ZIP', () => {
  it('同一原图只读取一次，正文和封面复用新的图片记录，外链和代码不变', async () => {
    const extra = '\n\n![外链](https://other.example/api/images/abc)\n\n`![示例](/api/images/no)`';
    const { service, imports, storage, read, tx } = setup([
      { ...post, contentMd: post.contentMd + extra },
      { ...post, slug: 'two', contentMd: '![测试][id]\n\n[id]: /api/images/abc?variant=thumb' },
    ]);
    const zip = Buffer.from(await service.exportPosts('s', owner));
    expect(read).toHaveBeenCalledExactlyOnceWith('abc', 'raw', owner);
    expect(unzipSync(zip)['images/abc.png']).toBeDefined();
    await service.createFromArchive(input, zip, owner);
    expect(storage.putObject).toHaveBeenCalledTimes(2);
    expect(tx.image.create).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({ spaceId: 'new', ownerId: 'u', visibility: 'private' }),
      select: { id: true },
    });
    expect(imports.insertDraft).toHaveBeenCalledTimes(2);
    expect(imports.insertDraft.mock.calls[0][2].contentMd).toBe(post.contentMd.replace('abc', 'copied') + extra);
    expect(imports.insertDraft.mock.calls[1][2].contentMd).toContain('[id]: /api/images/copied');
    expect(imports.insertDraft.mock.calls[0][3]).toEqual({
      coverImageId: 'copied', seriesOrder: 3, publishedAt: post.publishedAt,
    });
  });

  it('拒绝指定已有空间 ID', () => {
    const { service, spaces } = setup();
    const controller = new SpacesController(spaces as never, service, {} as never);
    expect(() => controller.createFromZip(JSON.stringify({ ...input, spaceId: 's' }),
      { buffer: Buffer.from('zip') } as never, owner)).toThrow();
    expect(spaces.create).not.toHaveBeenCalled();
  });

  it('损坏包不创建空间，写文章失败则清理原图和缩略图', async () => {
    const { service, spaces, imports, storage } = setup([post]);
    const zip = Buffer.from(await service.exportPosts('s', owner));
    const corrupt = Buffer.from(zip);
    corrupt[corrupt.indexOf('hello')] ^= 1;
    await expect(service.createFromArchive(input, corrupt, owner)).rejects.toThrow('ZIP');
    expect(spaces.create).not.toHaveBeenCalled();
    imports.insertDraft.mockRejectedValueOnce(new Error('失败'));
    await expect(service.createFromArchive(input, zip, owner)).rejects.toThrow('失败');
    expect(storage.deleteObject).toHaveBeenCalledTimes(2);
    expect(imports.indexCreated).not.toHaveBeenCalled();
  });
});
