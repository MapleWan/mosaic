import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { PERSONAL_PAGE_SIZE, type PersonalRef, type Viewer } from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { GrowthService } from '../agents/reviews/growth.service.js';
import { todayInZone } from '../journal/day.util.js';
import { JournalService } from '../journal/journal.service.js';
import type { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { PersonalKnowledgeService } from './personal-knowledge.service.js';

// 仅在显式指定的已迁移测试库内运行；不用默认 DATABASE_URL，不访问外部模型。
const url = process.env.PERSONAL_KNOWLEDGE_TEST_URL;
describe.skipIf(!url)('个人关联 · PostgreSQL', () => {
  it('跨页查询与同类关联去重和删除清理', async () => {
    const db = new PrismaService(new ConfigService({ DATABASE_URL: url! }));
    const service = new PersonalKnowledgeService(db);
    const userId = 'links-' + randomUUID().slice(0, 10);
    try {
      await db.user.create({ data: { id: userId, username: userId, passwordHash: 'test-only' } });
      const notes = Array.from({ length: PERSONAL_PAGE_SIZE + 1 }, (_, i) => ({
        id: userId + '-note-' + i, userId, content: 'links-' + i,
      }));
      await db.stickyNote.createMany({ data: notes });
      const first = await service.find(userId, { type: 'note', page: 1 });
      const second = await service.find(userId, { type: 'note', page: 2 });
      expect(first.hasMore).toBe(true);
      expect(second.hasMore).toBe(false);
      expect(new Set([...first.items, ...second.items].map((row) => row.id)).size).toBe(notes.length);
      const refs = notes.map(({ id }) => ({ type: 'note' as const, id }));
      await Promise.all([
        service.add(userId, { source: refs[0], targets: [refs[1]] }),
        service.add(userId, { source: refs[1], targets: [refs[0]] }),
      ]);
      expect((await service.links(userId, refs[1])).links).toMatchObject([{ item: refs[0] }]);
      await db.stickyNote.delete({ where: { id: refs[0].id } });
      expect(await service.counts(userId, 'note')).toEqual({});
    } finally {
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    }
  }, 30000);

  it('验证所有权、双向幂等、草稿改名与跨空间移动及删除清理', async () => {
    const db = new PrismaService(new ConfigService({ DATABASE_URL: url! }));
    const index = { schedule: vi.fn() };
    const service = new PersonalKnowledgeService(db);
    const growth = new GrowthService(db);
    const id = randomUUID().slice(0, 10);
    const me = 'links-' + id, other = 'other-' + id;
    const viewer: Viewer = { user: { id: me, username: me }, authenticated: true, canEdit: true };
    try {
      await db.user.createMany({ data: [me, other].map((userId) => ({
        id: userId, username: userId, passwordHash: 'test-only',
      })) });
      const space = await db.space.create({ data: { ownerId: me, slug: me, name: '测试' } });
      const second = await db.space.create({ data: { ownerId: me, slug: me + '-b', name: '迁移后' } });
      const post = await db.post.create({ data: {
        spaceId: space.id, title: '周末草稿', slug: 'hello', contentMd: '来自长文的片段',
      } });
      const first = await db.stickyNote.create({ data: { userId: me, content: '新点子 %_ 特殊字符' } });
      const foreign = await db.stickyNote.create({ data: { userId: other, content: '别人的私人想法' } });
      const entry = await db.dailyEntry.create({ data: {
        userId: me, day: new Date('2026-01-04'), contentMd: '初步尝试',
      } });
      const goal = await db.growthRecord.create({ data: { userId: me, data: { kind: 'goal', title: '目标' } } });
      const asset = await db.agentAsset.create({ data: {
        userId: me, type: 'memory', status: 'active', title: '工具偏好', content: '不参与关联',
      } });
      const article: PersonalRef = { type: 'post', id: post.id };
      const note: PersonalRef = { type: 'note', id: first.id };
      const journal: PersonalRef = { type: 'journal', id: entry.id };
      const theirNote: PersonalRef = { type: 'note', id: foreign.id };
      const memory = { kind: 'memory', title: '写作经验', body: '先写提纲', share: false,
        source: 'week', weeks: ['2025-12-29'] } as const;
      await growth.create(viewer, { ...memory, weeks: [...memory.weeks] });
      const [record] = await db.growthRecord.findMany({ where: { userId: me, id: { not: goal.id } } });
      const experience: PersonalRef = { type: 'growth_memory', id: record.id };
      expect(record.data).not.toHaveProperty('references');
      const found = await service.find(me, { page: 1 });
      expect(found.items.map((v) => v.id).sort()).toEqual([post.id, first.id, entry.id, record.id].sort());
      expect((await service.find(me, { page: 1, q: '%_' })).items).toMatchObject([note]);
      expect((await service.find(me, { page: 1, type: 'journal', from: '2026-01-04', through: '2026-01-04' })).items)
        .toMatchObject([{ ...journal, href: '/journal?day=2026-01-04#journal-log-heading' }]);
      for (const bad of [theirNote, { type: 'growth_memory' as const, id: goal.id },
        { type: 'growth_memory' as const, id: asset.id }]) {
        await expect(service.add(me, { source: article, targets: [note, bad] })).rejects.toThrow(NotFoundException);
      }
      expect(await db.growthRecord.count({ where: { userId: me } })).toBe(2);
      await expect(service.links(other, note)).rejects.toThrow(NotFoundException);
      await expect(service.add(other, { source: note, targets: [theirNote] })).rejects.toThrow(NotFoundException);
      await expect(service.add(me, { source: article, targets: [article] })).rejects.toThrow(BadRequestException);
      expect((await service.links(me, article)).links).toHaveLength(0);
      expect((await service.links(me, experience)).links).toHaveLength(0);
      await service.add(me, { source: experience, targets: [journal, note] });
      await Promise.all([1, 2].map(() => service.add(me, { source: article, targets: [note] })));
      const reverse = await service.add(me, { source: note, targets: [article] });
      expect(reverse.links).toHaveLength(2);
      expect(reverse.links).toContainEqual(expect.objectContaining({ direction: 'incoming', item: expect.objectContaining(experience) }));
      expect((await service.counts(me, 'note'))[first.id]).toBe(2);
      expect((await service.links(me, article)).links).toMatchObject([{ direction: 'outgoing', item: note }]);
      await expect(service.remove(other, reverse.links[0].id)).rejects.toThrow(NotFoundException);
      await db.post.update({ where: { id: post.id }, data: {
        spaceId: second.id, slug: 'changed', title: '已更名',
      } });
      expect((await service.links(me, note)).links.find((link) => link.item.id === post.id)?.item)
        .toMatchObject({ title: '已更名', href: '/' + second.slug + '/posts/changed' });
      const day = todayInZone(new Date());
      const today = await db.dailyEntry.create({ data: { userId: me, day: new Date(day), contentMd: '今天的记录', checkedIn: true } });
      const logs = new JournalService(db, index as unknown as KnowledgeIndexService);
      await logs.saveDay(day, { previousContentMd: today.contentMd, contentMd: '新版日志' }, viewer);
      await expect(logs.saveDay(day, { previousContentMd: today.contentMd, contentMd: '旧窗口编辑' }, viewer))
        .rejects.toThrow(ConflictException);
      const latest = await logs.getDay(day, viewer);
      expect(latest.entry?.contentMd).toBe('新版日志');
      const merged = await logs.saveDay(day, {
        previousContentMd: latest.entry!.contentMd, contentMd: '合并后的日志',
      }, viewer);
      expect(merged).toMatchObject({ id: today.id, contentMd: '合并后的日志', checkedIn: true });
      const relation = (await service.links(me, article)).links[0];
      await service.remove(me, relation.id);
      expect((await service.links(me, article)).links).toHaveLength(0);
      await db.stickyNote.delete({ where: { id: first.id } });
      expect((await service.links(me, experience)).links).toMatchObject([{ item: journal }]);
      await db.growthRecord.delete({ where: { id: record.id } });
      expect((await service.links(me, journal)).links).toHaveLength(0);
      await db.post.delete({ where: { id: post.id } });
    } finally {
      await db.post.deleteMany({ where: { space: { ownerId: me } } });
      await db.space.deleteMany({ where: { ownerId: me } });
      await db.user.deleteMany({ where: { id: { in: [me, other] } } });
      await db.$disconnect();
    }
  }, 30000);
});
