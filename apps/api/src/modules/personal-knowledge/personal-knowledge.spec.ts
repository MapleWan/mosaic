import {
  AddLinksSchema, CreatePostInputSchema, MAX_LINK_TARGETS, PersonalQuerySchema,
  PersonalRefSchema, PersonalRefsSchema, UpdatePostInputSchema,
} from '@maple/shared';
import { describe, expect, it } from 'vitest';

const note = { type: 'note', id: 'my-note' } as const;
const post = { type: 'post', id: 'my-post' } as const;
const memory = { type: 'growth_memory', id: 'my-experience' } as const;

describe('私人关联输入', () => {
  it('只接受四种个人记录，禁止自引、重复和超量提交，允许同类型关联', () => {
    for (const type of ['memory', 'asset', 'goal', 'decision', 'todo', 'agent_asset']) {
      expect(PersonalRefSchema.safeParse({ ...note, type }).success).toBe(false);
    }
    expect(AddLinksSchema.safeParse({ source: note, targets: [note] }).success).toBe(false);
    expect(AddLinksSchema.safeParse({ source: post, targets: [note, note] }).success).toBe(false);
    expect(AddLinksSchema.safeParse({ source: note, targets: [{ ...note, id: 'n2' }, post] }).success).toBe(true);
    const items = Array.from({ length: MAX_LINK_TARGETS }, (_, n) => ({ ...note, id: 'n' + n }));
    expect(PersonalRefsSchema.safeParse(items).success).toBe(true);
    expect(PersonalRefsSchema.safeParse([...items, memory]).success).toBe(false);
    expect(PersonalRefsSchema.safeParse([]).success).toBe(false);
  });

  it('忽略伪造的标题、跳转地址和账号，拒绝非法日期和页码', () => {
    expect(PersonalRefSchema.parse({ ...memory, title: '伪造', href: '/admin', userId: 'other' }))
      .toEqual(memory);
    for (const query of [{ from: '2026-02-29' }, { through: '0000-01-01' },
      { from: '2026-12-31', through: '2026-12-30' }, { page: 0 }, { q: 'a\0b' }]) {
      expect(PersonalQuerySchema.safeParse(query).success).toBe(false);
    }
    expect(PersonalQuerySchema.parse({ q: ' %_  ' })).toEqual({ page: 1, q: '%_' });
  });

  it('新文章可附带关联，修改正文时不能改写关联', () => {
    const input = { title: '文章', references: [note, memory] };
    expect(CreatePostInputSchema.parse(input)).toMatchObject({ ...input, status: 'draft', visibility: 'private' });
    expect(CreatePostInputSchema.safeParse({ ...input, status: 'published', visibility: 'public' }).success).toBe(true);
    expect(UpdatePostInputSchema.parse({ ...input, title: '改名' })).toEqual({ title: '改名' });
  });
});
