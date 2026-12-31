import { Injectable, NotFoundException } from '@nestjs/common';
import {
  PersonalTypeSchema, refKey, type AddLinks, type LinkCounts,
  type PersonalLinks, type PersonalQuery, type PersonalRef, type PersonalType,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { addReferences, findRecords, loadRecords, toPersonalItem } from './records.js';

@Injectable()
export class PersonalKnowledgeService {
  constructor(private readonly db: PrismaService) {}

  find(userId: string, query: PersonalQuery) {
    return findRecords(this.db, userId, query);
  }

  async links(userId: string, ref: PersonalRef): Promise<PersonalLinks> {
    await loadRecords(this.db, userId, [ref]);
    const rows = await this.db.knowledgeLink.findMany({
      where: { userId, OR: [
        { sourceType: ref.type, sourceId: ref.id },
        { targetType: ref.type, targetId: ref.id },
      ] },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const pairs = rows.map((r) => {
      const out = ref.type === r.sourceType && ref.id === r.sourceId;
      return {
        id: r.id,
        direction: out ? 'outgoing' as const : 'incoming' as const,
        other: { type: PersonalTypeSchema.parse(out ? r.targetType : r.sourceType), id: out ? r.targetId : r.sourceId },
      };
    });
    const records = await loadRecords(this.db, userId, pairs.map((p) => p.other), { allowMissing: true });
    const items = new Map(records.map((row) => [refKey(row), toPersonalItem(row)]));
    return {
      links: pairs.flatMap(({ other, ...link }) => {
        const item = items.get(refKey(other));
        return item ? [{ ...link, item }] : [];
      }),
    };
  }

  async counts(userId: string, type: PersonalType): Promise<LinkCounts> {
    // 便笺墙和成长档案一次取齐角标，避免逐卡发请求。
    const rows = await this.db.$queryRaw<{ id: string; total: number }[]>`
      SELECT id, count(*)::integer AS total FROM (
        SELECT source_id AS id FROM knowledge_links WHERE user_id = ${userId} AND source_type = ${type}
        UNION ALL
        SELECT target_id AS id FROM knowledge_links WHERE user_id = ${userId} AND target_type = ${type}
      ) pairs GROUP BY id`;
    return Object.fromEntries(rows.map((row) => [row.id, row.total]));
  }

  async add(userId: string, { source, targets }: AddLinks) {
    await this.db.$transaction((tx) => addReferences(tx, userId, source, targets));
    return this.links(userId, source);
  }

  async remove(userId: string, id: string) {
    const result = await this.db.knowledgeLink.deleteMany({ where: { userId, id } });
    if (!result.count) throw new NotFoundException('关联不存在');
  }
}
