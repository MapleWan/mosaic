import { GrowthDataSchema, goalValue } from '@maple/shared';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';

export type PlanningContext = {
  memories: string[];
  goals: { title: string; deadline: string; progress: string }[];
};

// 仅分享经过确认的记录。决策正文、目标进度备注和已达成的目标都不进入模型上下文。
export async function planningContext(db: PrismaService, userId: string): Promise<PlanningContext> {
  const rows = await db.growthRecord.findMany({
    where: { userId, data: { path: ['share'], equals: true } },
    select: { data: true }, orderBy: { updatedAt: 'desc' },
  });
  const context: PlanningContext = { memories: [], goals: [] };
  for (const row of rows) {
    const data = GrowthDataSchema.parse(row.data);
    if (data.kind === 'memory' && data.share && context.memories.length < 8) {
      context.memories.push((data.title + ' · ' + data.body).slice(0, 320));
    }
    if (data.kind === 'goal' && data.share && goalValue(data) < data.target && context.goals.length < 5) {
      context.goals.push({
        title: data.title, deadline: data.deadline,
        progress: goalValue(data) + '/' + data.target + ' ' + data.unit,
      });
    }
  }
  return context;
}

