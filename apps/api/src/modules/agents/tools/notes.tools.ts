import { z } from 'zod';
import { MAX_NOTE_ACTIVITY_ITEMS } from '@maple/shared';
import { defineAgentTool } from './define-agent-tool.js';

/**
 * 便笺相关工具（全部只读，两个各管一段）。
 *
 * notes.listActivity 存在的理由与 posts.listActivity 相同：「生成每日日志」——
 * 便笺接住的是当天随手记下的念头，往往正是日志里「想法 / 线索」那一节的素材。
 * 便笺不挂在任何一天，所以按 updatedAt 圈定「当天动过」，createdToday 区分新建与编辑。
 * 摘录只有 160 字，不够引用原文时用 notes.read 按 id 深读全文（单张上限 2000 字，一次给完）。
 */
export const notesListActivityTool = defineAgentTool({
  key: 'notes.listActivity',
  title: '当天的便笺动态',
  kind: 'read',
  confirm: 'none',
  // 30 条 × 160 字摘录 + JSON 字段开销，默认 4000 预算会把列表截成半截 JSON
  resultCharBudget: 10_000,
  description:
    '读取当前用户某一天新增或编辑过的便笺：短摘录（最长 160 字）、是否当天新建（createdToday）、是否置顶与创建 / 更新时间。' +
    '只含当天有动静的便笺（新建或编辑），只含自己的便笺。' +
    '生成每日日志时与 posts.listActivity 并列取素材：便笺是随手的念头，把它提炼成日志里的想法与线索，不要整段照抄。' +
    '日期用 YYYY-MM-DD；省略 day 就是今天（服务端按 Asia/Shanghai 判定）。',
  schema: z.object({
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式须为 YYYY-MM-DD')
      .optional(),
    limit: z.number().int().min(1).max(MAX_NOTE_ACTIVITY_ITEMS).optional(),
  }),
  run: (ctx, input) =>
    ctx.services.notes.listActivity(ctx.viewer, { day: input.day, limit: input.limit }),
});

/**
 * notes.read：深读单张便笺的全文。
 *
 * 它是 listActivity / knowledge.search 的后续：两处都只给短摘录或命中片段，
 * 用户说「那张便笺原文怎么写的」时只能拿 id 来这里取。正文上限 2000 字，
 * 不需要窗口游标，默认结果预算就装得下。
 */
export const notesReadTool = defineAgentTool({
  key: 'notes.read',
  title: '读取一张便笺的全文',
  kind: 'read',
  confirm: 'none',
  description:
    '按 id 读取当前用户某一张便笺的完整正文（含颜色、置顶与创建 / 更新时间）。' +
    'id 来自 notes.listActivity 或 knowledge.search 的命中结果，不要凭文字编造；' +
    '当天的便笺先用 notes.listActivity 拿候选，凭印象找旧便笺先 knowledge.search（sources 收窄到 note）。' +
    '查不到就是不存在或不是用户的便笺，如实说没找到。',
  schema: z.object({
    id: z.string().min(1).max(64),
  }),
  run: (ctx, input) => ctx.services.notes.read(ctx.viewer, input.id),
});