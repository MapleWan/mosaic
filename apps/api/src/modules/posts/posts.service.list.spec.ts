import { describe, expect, it, vi } from 'vitest';
import { PostListQuerySchema, type Viewer } from '@maple/shared';
import { PostAccessService } from '../../common/visibility/post-access.service.js';
import { PostsService } from './posts.service.js';

const access = new PostAccessService();
const viewers: Viewer[] = [
  { authenticated: false, canEdit: false },
  { authenticated: true, canEdit: true, user: { id: 'owner', username: 'maple' } },
];

describe('空间文章筛选', () => {
  it.each(viewers)('私密筛选保留原有可见性条件，分页计数一致 ($authenticated)', async viewer => {
    const count = vi.fn(async () => 0);
    const findMany = vi.fn(async () => []);
    const service = new PostsService(
      { post: { count, findMany }, $transaction: (ops: Promise<unknown>[]) => Promise.all(ops) } as never,
      { requireReadable: async () => ({ id: 'space' }) } as never,
      access, {} as never, {} as never, {} as never,
    );
    const query = PostListQuerySchema.parse({ page: '2', pageSize: '8', visibility: 'private' });
    await service.list('notes', query, viewer);
    const where = { ...access.whereFor(viewer), spaceId: 'space', AND: [{ visibility: 'private' }] };
    expect(count).toHaveBeenCalledWith({ where });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where, skip: 8, take: 8 }));
  });
});
