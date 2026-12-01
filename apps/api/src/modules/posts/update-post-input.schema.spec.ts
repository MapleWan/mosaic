import { describe, expect, it } from 'vitest';
import {
  CreatePostInputSchema,
  MAX_POST_CONTENT_LENGTH,
  UpdatePostInputSchema,
} from '@maple/shared';

/**
 * 回归（数据丢失级）：UpdatePostInputSchema 曾由 `CreatePostInputSchema.partial()` 派生。
 * zod v4 的 .partial() 只把字段包成 optional，字段自身的 .default() 在「键缺失」时依然补值，
 * 于是 PATCH { status: 'published' } 的解析结果里凭空多出 contentMd: '' / visibility: 'private'，
 * 服务层无法区分「没传」与「传了空串」，正文被清空写库（实测 33 字符 → 0 字符）。
 */
const hasOwn = (value: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

describe('UpdatePostInputSchema：未提供 = 不修改', () => {
  it('只提交 status 时不注入 contentMd / visibility 默认值', () => {
    const parsed = UpdatePostInputSchema.parse({ status: 'published' });

    expect(hasOwn(parsed, 'contentMd')).toBe(false);
    expect(hasOwn(parsed, 'visibility')).toBe(false);
    expect(Object.keys(parsed)).toEqual(['status']);
  });

  it('只提交 visibility 时不注入 contentMd / status 默认值', () => {
    const parsed = UpdatePostInputSchema.parse({ visibility: 'public' });

    expect(hasOwn(parsed, 'contentMd')).toBe(false);
    expect(hasOwn(parsed, 'status')).toBe(false);
    expect(Object.keys(parsed)).toEqual(['visibility']);
  });

  it('只提交 title 时不注入任何默认值', () => {
    const parsed = UpdatePostInputSchema.parse({ title: '改个标题' });

    expect(Object.keys(parsed)).toEqual(['title']);
  });

  it('空对象解析结果不含任何键', () => {
    expect(UpdatePostInputSchema.parse({})).toEqual({});
  });

  it('显式提交 contentMd: "" 时保留空串（合法的「清空正文」）', () => {
    const parsed = UpdatePostInputSchema.parse({ contentMd: '' });

    expect(hasOwn(parsed, 'contentMd')).toBe(true);
    expect(parsed.contentMd).toBe('');
  });

  it('显式提交正文时原样透传', () => {
    const parsed = UpdatePostInputSchema.parse({ contentMd: '新的正文' });

    expect(parsed.contentMd).toBe('新的正文');
  });

  it('校验约束仍然生效：超长正文 / 非法枚举一律拒绝', () => {
    expect(
      UpdatePostInputSchema.safeParse({ contentMd: 'x'.repeat(MAX_POST_CONTENT_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(UpdatePostInputSchema.safeParse({ status: 'archived' }).success).toBe(false);
    expect(UpdatePostInputSchema.safeParse({ title: '' }).success).toBe(false);
  });
});

describe('CreatePostInputSchema：新建侧默认行为不变', () => {
  it('只给 title 时补 contentMd: "" / private / draft', () => {
    const parsed = CreatePostInputSchema.parse({ title: '草稿' });

    expect(parsed.contentMd).toBe('');
    expect(parsed.visibility).toBe('private');
    expect(parsed.status).toBe('draft');
  });

  it('显式提供的正文与可见性不被默认值覆盖', () => {
    const parsed = CreatePostInputSchema.parse({
      title: '已发布',
      contentMd: '正文',
      visibility: 'public',
      status: 'published',
    });

    expect(parsed.contentMd).toBe('正文');
    expect(parsed.visibility).toBe('public');
    expect(parsed.status).toBe('published');
  });
});
