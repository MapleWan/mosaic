import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  GrowthDataSchema, type GrowthData, type GrowthEdit, type GrowthList, type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { todayInZone } from '../../journal/day.util.js';
import { requireUserId } from '../runtime/agent-context.js';

@Injectable()
export class GrowthService {
  constructor(private readonly db: PrismaService) {}

  async list(viewer: Viewer): Promise<GrowthList> {
    const rows = await this.db.growthRecord.findMany({
      where: { userId: requireUserId(viewer) },
      select: { id: true, version: true, createdAt: true, data: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    return {
      today: todayInZone(new Date()),
      records: rows.map((r) => ({
        ...r, createdAt: r.createdAt.toISOString(), data: GrowthDataSchema.parse(r.data),
      })),
    };
  }

  async create(viewer: Viewer, data: GrowthData) {
    const userId = requireUserId(viewer);
    if ((data.kind === 'decision' && data.result) || (data.kind === 'goal' && data.updates.length)) {
      throw new BadRequestException('请先建立档案，再记录进展或结果');
    }
    await this.db.growthRecord.create({ data: { userId, data } });
  }

  async edit(viewer: Viewer, id: string, { data, version }: GrowthEdit) {
    const userId = requireUserId(viewer);
    const row = await this.db.growthRecord.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('档案不存在');
    const old = GrowthDataSchema.parse(row.data);
    const changed = () => new ConflictException('记录已更新，请刷新页面再试');
    if (row.version !== version || old.kind !== data.kind) throw changed();
    const today = todayInZone(new Date());
    if (old.kind === 'goal' && data.kind === 'goal') {
      const next = data.updates;
      if (JSON.stringify(next.slice(0, old.updates.length)) !== JSON.stringify(old.updates)
        || next.length > old.updates.length + 1
        || (next.length > old.updates.length && next.at(-1)?.day !== today)) {
        throw new BadRequestException('只能追加今天的进度');
      }
    }
    if (old.kind === 'decision' && data.kind === 'decision') {
      if (data.result && data.result.day !== (old.result?.day ?? today)) throw changed();
      if (old.result && !data.result) throw changed();
      if ((old.result || data.result) && (data.expected !== old.expected || data.reason !== old.reason
        || data.title !== old.title || data.risk !== old.risk || data.reviewDay !== old.reviewDay)) {
        throw new BadRequestException('回访时保留原始决策和预期');
      }
    }
    const updated = await this.db.growthRecord.updateMany({
      where: { userId, id, version }, data: { data, version: { increment: 1 } },
    });
    if (!updated.count) throw changed();
  }

  async remove(viewer: Viewer, id: string, version: number) {
    const removed = await this.db.growthRecord.deleteMany({ where: { userId: requireUserId(viewer), id, version } });
    if (!removed.count) throw new ConflictException('记录已更新或已删除，请刷新页面');
  }
}
