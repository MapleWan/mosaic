import { NotFoundException } from '@nestjs/common';
import type { Viewer } from '@maple/shared';
import { describe, expect, it } from 'vitest';
import { PostAccessService, type ReadablePostShape } from './post-access.service.js';

const ANONYMOUS: Viewer = { authenticated: false, canEdit: false };
const ADMIN: Viewer = {
  authenticated: true,
  user: { id: 'user_1', username: 'maple' },
  canEdit: true,
};

const service = new PostAccessService();

function makePost(
  status: ReadablePostShape['status'],
  visibility: ReadablePostShape['visibility'],
  spaceVisibility: ReadablePostShape['space']['visibility'],
): ReadablePostShape {
  return { status, visibility, space: { visibility: spaceVisibility } };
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

  it('站长 whereFor 不加任何过滤（可见草稿与私密）', () => {
    expect(service.whereFor(ADMIN)).toEqual({});
  });
});

describe('PostAccessService.assertReadable：匿名 / 站长 × 可见性 × 空间 × 状态 全矩阵', () => {
  const statuses: ReadablePostShape['status'][] = ['draft', 'published'];
  const visibilities: ReadablePostShape['visibility'][] = ['public', 'private'];
  const spaceVisibilities: ReadablePostShape['space']['visibility'][] = ['public', 'private'];
  const viewers: { label: string; viewer: Viewer }[] = [
    { label: '匿名', viewer: ANONYMOUS },
    { label: '站长', viewer: ADMIN },
  ];

  for (const { label, viewer } of viewers) {
    for (const status of statuses) {
      for (const visibility of visibilities) {
        for (const spaceVisibility of spaceVisibilities) {
          const readable =
            viewer.canEdit ||
            (status === 'published' &&
              visibility === 'public' &&
              spaceVisibility === 'public');
          const name = `${label} / ${status} / ${visibility} / 空间${spaceVisibility}`;

          it(`${name} → ${readable ? '可读' : '404'}`, () => {
            const post = makePost(status, visibility, spaceVisibility);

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
    expect(() => service.assertReadable(null, ADMIN)).toThrow(NotFoundException);
  });
});

describe('PostAccessService.canReadSpace', () => {
  it('匿名只能读公开空间', () => {
    expect(service.canReadSpace({ visibility: 'public' }, ANONYMOUS)).toBe(true);
    expect(service.canReadSpace({ visibility: 'private' }, ANONYMOUS)).toBe(false);
  });

  it('站长可读任意空间', () => {
    expect(service.canReadSpace({ visibility: 'private' }, ADMIN)).toBe(true);
  });
});
