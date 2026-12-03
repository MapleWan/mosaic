import { NotFoundException } from '@nestjs/common';
import type { Viewer } from '@maple/shared';
import { describe, expect, it } from 'vitest';
import { PostAccessService, type ReadablePostShape } from './post-access.service.js';

const ANONYMOUS: Viewer = { authenticated: false, canEdit: false };
const OWNER: Viewer = {
  authenticated: true,
  user: { id: 'user_1', username: 'maple' },
  canEdit: true,
};
const OTHER: Viewer = {
  authenticated: true,
  user: { id: 'user_2', username: 'guest' },
  canEdit: true,
};

const service = new PostAccessService();

function makePost(
  status: ReadablePostShape['status'],
  visibility: ReadablePostShape['visibility'],
  spaceVisibility: ReadablePostShape['space']['visibility'],
  ownerId = 'user_1',
): ReadablePostShape {
  return { status, visibility, space: { visibility: spaceVisibility, ownerId } };
}

describe('PostAccessService.publicWhere', () => {
  it('匿名过滤条件只含 已发布 + 公开 + 空间公开', () => {
    expect(service.publicWhere()).toEqual({
      status: 'published',
      visibility: 'public',
      space: { visibility: 'public' },
    });
  });

  it('匿名 whereFor 与 publicWhere 完全一致', () => {
    expect(service.whereFor(ANONYMOUS)).toEqual(service.publicWhere());
  });

  it('登录用户 whereFor = 公开 OR 自己 owner 的空间', () => {
    expect(service.whereFor(OWNER)).toEqual({
      OR: [service.publicWhere(), { space: { ownerId: 'user_1' } }],
    });
  });
});

describe('PostAccessService.assertReadable：匿名 / owner / 他人 × 可见性 × 空间 × 状态 全矩阵', () => {
  const statuses: ReadablePostShape['status'][] = ['draft', 'published'];
  const visibilities: ReadablePostShape['visibility'][] = ['public', 'private'];
  const spaceVisibilities: ReadablePostShape['space']['visibility'][] = ['public', 'private'];
  const viewers: { label: string; viewer: Viewer; ownerId: string }[] = [
    { label: '匿名', viewer: ANONYMOUS, ownerId: 'user_1' },
    { label: 'owner', viewer: OWNER, ownerId: 'user_1' },
    { label: '他人', viewer: OTHER, ownerId: 'user_1' },
  ];

  for (const { label, viewer, ownerId } of viewers) {
    for (const status of statuses) {
      for (const visibility of visibilities) {
        for (const spaceVisibility of spaceVisibilities) {
          const isOwner = viewer.user?.id === ownerId;
          const readable =
            isOwner ||
            (status === 'published' &&
              visibility === 'public' &&
              spaceVisibility === 'public');
          const name = `${label} / ${status} / ${visibility} / 空间${spaceVisibility}`;

          it(`${name} → ${readable ? '可读' : '404'}`, () => {
            const post = makePost(status, visibility, spaceVisibility, ownerId);

            if (readable) {
              expect(() => service.assertReadable(post, viewer)).not.toThrow();
            } else {
              expect(() => service.assertReadable(post, viewer)).toThrow(NotFoundException);
            }
          });
        }
      }
    }
  }

  it('传入 null 一律 404（不泄露存在性）', () => {
    expect(() => service.assertReadable(null, OWNER)).toThrow(NotFoundException);
  });
});

describe('PostAccessService.assertWritable：仅空间 owner 可写', () => {
  it('owner 可写自己的草稿 / 私密文章', () => {
    expect(() => service.assertWritable(makePost('draft', 'private', 'private'), OWNER)).not.toThrow();
  });

  it('他人即使已登录也不可写（404 不泄露存在性）', () => {
    expect(() => service.assertWritable(makePost('published', 'public', 'public'), OTHER)).toThrow(
      NotFoundException,
    );
  });

  it('匿名不可写任何文章', () => {
    expect(() => service.assertWritable(makePost('published', 'public', 'public'), ANONYMOUS)).toThrow(
      NotFoundException,
    );
  });
});

describe('PostAccessService.canReadSpace', () => {
  it('匿名只能读公开空间', () => {
    expect(service.canReadSpace({ visibility: 'public', ownerId: 'user_1' }, ANONYMOUS)).toBe(true);
    expect(service.canReadSpace({ visibility: 'private', ownerId: 'user_1' }, ANONYMOUS)).toBe(false);
  });

  it('owner 可读自己的私密空间，他人不可', () => {
    expect(service.canReadSpace({ visibility: 'private', ownerId: 'user_1' }, OWNER)).toBe(true);
    expect(service.canReadSpace({ visibility: 'private', ownerId: 'user_1' }, OTHER)).toBe(false);
  });
});
