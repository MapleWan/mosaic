import { z } from 'zod';
import {
  CreateTodosItemSchema,
  DayStringSchema,
  isValidTimeRange,
  MAX_JOURNAL_CONTENT_LENGTH,
  MAX_TODO_TEXT_LENGTH,
  TimeStringSchema,
} from '@maple/shared';
import { defineAgentTool } from './define-agent-tool.js';

/**
 * 每日记录相关工具。
 *
 * 分两类：
 * - 只读（kind:'read', confirm:'none'）：主智能体与记录管家都能直接调用，用来回答事实问题；
 * - 写（kind:'write', confirm:'proposal'）：对话里**不执行**，只生成一条待用户确认的提案，
 *   用户点「批准执行」之后才真正落库。
 *
 * 归属一律来自 ctx.viewer，因此所有入参 schema 里都没有 userId 之类的字段：
 * 模型没有任何方式指定「写到谁名下」。
 */

/** 待办条目：文本 + 当天内的起止时刻（可留空）+ 可选完成状态（建即完成） */
const todoItemSchema = CreateTodosItemSchema;

/** 只看标题与完成状态，正文只留开头一段：时间线一次要回好几天，正文全文会把上下文吃光 */
function trimEntry(entry: {
  day: string;
  contentMd: string;
  checkedIn: boolean;
  updatedAt: string;
  todos: { id: string; text: string; done: boolean; startTime?: string | null; endTime?: string | null }[];
}) {
  return {
    day: entry.day,
    checkedIn: entry.checkedIn,
    updatedAt: entry.updatedAt,
    contentPreview: entry.contentMd.length > 400 ? `${entry.contentMd.slice(0, 400)}…` : entry.contentMd,
    todos: entry.todos.map((todo) => ({
      id: todo.id,
      text: todo.text,
      done: todo.done,
      startTime: todo.startTime ?? null,
      endTime: todo.endTime ?? null,
    })),
  };
}

export const journalGetTodayTool = defineAgentTool({
  key: 'journal.getToday',
  title: '当天的每日记录',
  kind: 'read',
  confirm: 'none',
  description:
    '读取当前用户今天（Asia/Shanghai 口径）的每日记录：正文、待办清单与连续打卡统计。' +
    '凡是问题涉及「我今天/今天记了什么、还有什么没做完、连续打卡多少天」，必须先调用本工具再回答；' +
    '不要凭想象编造内容。本会话已读过且用户只是追问/继续时，可直接复用上次结果；问最新状态时重新调用。制定计划时可传 includePlanning=true。',
  schema: z.object({ includePlanning: z.boolean().optional().describe('仅制定计划时请求已授权的经验和目标') }),
  run: async (ctx, input) => {
    const today = await ctx.services.journal.getToday(ctx.viewer);
    if (!input.includePlanning || ctx.agentKey !== 'journal-keeper' || !ctx.services.journal.planning) return today;
    return { ...today, planning: await ctx.services.journal.planning() };
  },
});

export const journalGetDayTool = defineAgentTool({
  key: 'journal.getDay',
  title: '某一天的记录',
  kind: 'read',
  confirm: 'none',
  description:
    '读取当前用户某一天的每日记录（正文 + 当天待办 + 打卡状态）。' +
    '当用户问「昨天/上周三我记了什么」「前天还有哪些没做完」时调用它；' +
    '日期用 YYYY-MM-DD（「今天」先调用 journal.getToday 拿到服务端给的日期）。' +
    '这一天什么都没写时 entry 为 null，如实告诉用户没有记录，不要编造。',
  schema: z.object({ day: DayStringSchema }),
  run: (ctx, input) => ctx.services.journal.getDay(input.day, ctx.viewer),
});

export const journalGetTimelineTool = defineAgentTool({
  key: 'journal.getTimeline',
  title: '历史记录时间线',
  kind: 'read',
  confirm: 'none',
  description:
    '按天倒序读取当前用户的历史每日记录（每天一条，含当天待办与打卡状态），用于回顾最近一段时间。' +
    '当用户问「我最近都记了什么」「这周过得怎么样」「上周有哪些没做完」时调用它。' +
    '默认返回最近 7 天；正文只给开头一段，需要完整正文时再用 journal.getDay 取那一天。',
  schema: z.object({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(30).default(7),
  }),
  run: (ctx, input) =>
    ctx.services.journal
      .getTimeline({ page: input.page, pageSize: input.pageSize }, ctx.viewer)
      .then((timeline) => ({
        page: timeline.page,
        pageSize: timeline.pageSize,
        total: timeline.total,
        totalPages: timeline.totalPages,
        items: timeline.items.map(trimEntry),
      })),
});

export const journalListTodoTemplatesTool = defineAgentTool({
  key: 'journal.listTodoTemplates',
  title: '固定待办模板',
  kind: 'read',
  confirm: 'none',
  description:
    '读取当前用户的固定待办模板（如「工作日」「周末」这类每天固定要做的事）。' +
    '当用户说「按我的固定待办安排今天」「套用工作日模板」时，先用它拿到模板 id 与条目，再走套用工具。' +
    '没有任何模板时如实告诉用户，不要凭空编一份。',
  schema: z.object({}),
  run: (ctx) => ctx.services.journal.listTodoTemplates(ctx.viewer),
});

export const journalAddTodosTool = defineAgentTool({
  key: 'journal.addTodos',
  title: '新增待办',
  kind: 'write',
  confirm: 'proposal',
  description:
    '把一批待办追加到某一天（追加语义：当天已有「文本与时间段都相同且未完成」的条目会自动跳过，不覆盖已有待办）。' +
    '用户说「加个待办」「把这几件事记到今天」「帮我安排明天的计划」时用它；' +
    '推荐待办时也用它，把建议变成一条待确认的提案。' +
    '用户同时要求「标记为已完成」时，直接在对应条目的 done 字段设 true（doneAt 由服务端写入）；' +
    '不要为此再调 journal.updateTodo —— 新待办在用户批准前还没有 id。' +
    '本工具只生成待用户确认的提案，不会立即写入：调用后必须提醒用户在提案卡上确认，' +
    '并且不要声称待办已经加好。',
  schema: z.object({
    day: DayStringSchema,
    items: z.array(todoItemSchema).min(1).max(50),
  }),
  proposalSummary: (input) => {
    const texts = input.items.map((item) => (item.done ? `${item.text}（已完成）` : item.text));
    const head = texts.slice(0, 3).join('、');
    const more = texts.length > 3 ? ` 等 ${texts.length} 条` : '';
    return `向 ${input.day} 追加待办：${head}${more}`;
  },
  // 提案卡上可取消勾选不想要的条目：multiFilter 只能筛 args.items 已有候选，不是新写入通道
  proposalInteraction: (input) => ({
    type: 'multiFilter',
    key: 'items',
    label: '勾选要添加的条目',
    options: input.items.map((item, index) => {
      const base =
        item.startTime || item.endTime
          ? `${brief(item.text, 80)}（${item.startTime ?? '不限'} - ${item.endTime ?? '不限'}）`
          : brief(item.text, 100);
      return {
        value: String(index),
        label: item.done ? `${base}（已完成）` : base,
      };
    }),
  }),
  run: (ctx, input) => ctx.services.journal.createTodos(input, ctx.viewer),
});

export const journalSaveEntryTool = defineAgentTool({
  key: 'journal.saveEntry',
  title: '写入每日日志',
  kind: 'write',
  confirm: 'proposal',
  description:
    '写入某一天的日志正文（Markdown）。' +
    'mode=append 时追加到当天已有正文之后（默认，适合生成今日总结）；mode=replace 时整篇覆盖（仅当用户明确要求「覆盖/重写当天日志」时用）。' +
    '用户说「帮我写今天的日志」「把今天做的事整理成日报」时用它。' +
    '本工具只生成待用户确认的提案，不会立即写入：调用后必须提醒用户在提案卡上确认，' +
    '并且不要声称日志已经保存。',
  schema: z.object({
    day: DayStringSchema,
    contentMd: z.string().min(1).max(MAX_JOURNAL_CONTENT_LENGTH),
    mode: z.enum(['append', 'replace']).default('append'),
  }),
  proposalSummary: (input) =>
    `${input.mode === 'replace' ? '覆盖' : '追加'}写入 ${input.day} 的日志正文（约 ${input.contentMd.length} 字）`,
  run: async (ctx, input) => {
    if (input.mode === 'replace') {
      return ctx.services.journal.saveDay(input.day, { contentMd: input.contentMd }, ctx.viewer);
    }
    // 追加：先读当天已有正文再拼接。两次调用不在同一事务里，
    // 但正文写入是整段覆盖（upsert），最坏情况是丢掉并发写入的那一段，而不是写坏数据。
    const current = await ctx.services.journal.getDay(input.day, ctx.viewer);
    const existing = current.entry?.contentMd?.trim() ?? '';
    const contentMd = existing ? `${existing}\n\n${input.contentMd}` : input.contentMd;
    return ctx.services.journal.saveDay(input.day, { contentMd }, ctx.viewer);
  },
});

/** 摘要里截断文本，避免提案卡被一条超长待办撑爆 */
function brief(text: string, max = 24): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export const journalUpdateTodoTool = defineAgentTool({
  key: 'journal.updateTodo',
  title: '修改待办',
  kind: 'write',
  confirm: 'proposal',
  description:
    '修改一条已有待办：可改文本、标记完成/取消完成、调整当天内的起止时刻（未提供的字段保持不变）。' +
    '必须先用 journal.getToday / journal.getDay 拿到待办 id，不能凭猜测写 id。' +
    '本工具只生成待用户确认的提案，不会立即写入：调用后必须提醒用户在提案卡上确认，' +
    '并且不要声称已经改好。',
  schema: z
    .object({
      id: z.string().min(1),
      text: z.string().min(1).max(MAX_TODO_TEXT_LENGTH).optional(),
      done: z.boolean().optional(),
      startTime: TimeStringSchema.nullable().optional(),
      endTime: TimeStringSchema.nullable().optional(),
    })
    .refine(
      (value) =>
        value.text !== undefined ||
        value.done !== undefined ||
        value.startTime !== undefined ||
        value.endTime !== undefined,
      { message: '至少要修改一个字段' },
    )
    .refine(isValidTimeRange, { message: '结束时刻不能早于开始时刻', path: ['endTime'] }),
  proposalSummary: async (input, ctx) => {
    const changes: string[] = [];
    if (input.done !== undefined) {
      changes.push(input.done ? '标记为已完成' : '取消完成');
    }
    if (input.text !== undefined) {
      changes.push(`文本改为「${input.text}」`);
    }
    if (input.startTime !== undefined || input.endTime !== undefined) {
      changes.push(`时间调整为 ${input.startTime ?? '不限'} - ${input.endTime ?? '不限'}`);
    }
    // 把 id 解析成待办文本给用户看；查不到（已删 / 异常）才退回 id
    const todo = await ctx.services.journal.getTodo(input.id, ctx.viewer);
    const label = todo ? `「${brief(todo.text)}」` : ` ${input.id}`;
    return `更新待办${label}：${changes.join('、')}`;
  },
  run: (ctx, input) => {
    const patch: {
      text?: string;
      done?: boolean;
      startTime?: string | null;
      endTime?: string | null;
    } = {};
    if (input.text !== undefined) patch.text = input.text;
    if (input.done !== undefined) patch.done = input.done;
    if (input.startTime !== undefined) patch.startTime = input.startTime;
    if (input.endTime !== undefined) patch.endTime = input.endTime;
    return ctx.services.journal.updateTodo(input.id, patch, ctx.viewer);
  },
});

export const journalDeleteTodoTool = defineAgentTool({
  key: 'journal.deleteTodo',
  title: '删除待办',
  kind: 'write',
  confirm: 'proposal',
  description:
    '删除一条已有待办。用户明确说「删掉」「不用做了」时使用。' +
    '必须先用 journal.getToday / journal.getDay 拿到待办 id。' +
    '本工具只生成待用户确认的提案，不会立即写入：调用后必须提醒用户在提案卡上确认，' +
    '并且不要声称已经删除。',
  schema: z.object({ id: z.string().min(1) }),
  proposalSummary: async (input, ctx) => {
    const todo = await ctx.services.journal.getTodo(input.id, ctx.viewer);
    const label = todo ? `「${brief(todo.text)}」` : ` ${input.id}`;
    return `删除待办${label}`;
  },
  run: (ctx, input) => ctx.services.journal.deleteTodo(input.id, ctx.viewer),
});

export const journalCheckinTool = defineAgentTool({
  key: 'journal.checkin',
  title: '打卡',
  kind: 'write',
  confirm: 'proposal',
  description:
    '给某一天打卡或取消打卡（连续天数会随之重算）。用户说「帮我打卡」「今天不打卡了」时使用。' +
    '本工具只生成待用户确认的提案，不会立即写入：调用后必须提醒用户在提案卡上确认，' +
    '并且不要声称已经打卡。',
  schema: z.object({
    day: DayStringSchema,
    checkedIn: z.boolean(),
  }),
  proposalSummary: (input) => `${input.checkedIn ? '打卡' : '取消打卡'}：${input.day}`,
  run: (ctx, input) => ctx.services.journal.checkin(input.day, { checkedIn: input.checkedIn }, ctx.viewer),
});

export const journalApplyTodoTemplateTool = defineAgentTool({
  key: 'journal.applyTodoTemplate',
  title: '套用待办模板',
  kind: 'write',
  confirm: 'proposal',
  description:
    '把一份固定待办模板追加到某一天（不覆盖当天已有待办，完全相同的未完成项自动跳过）。' +
    '必须先用 journal.listTodoTemplates 拿到模板 id。' +
    '本工具只生成待用户确认的提案，不会立即写入：调用后必须提醒用户在提案卡上确认，' +
    '并且不要声称已经套用。',
  schema: z.object({
    day: DayStringSchema,
    templateId: z.string().min(1),
  }),
  proposalSummary: async (input, ctx) => {
    const templates = await ctx.services.journal.listTodoTemplates(ctx.viewer);
    const name = templates.find((t) => t.id === input.templateId)?.name;
    return `把待办模板${name ? `「${brief(name)}」` : ''}套用到 ${input.day}`;
  },
  run: (ctx, input) => ctx.services.journal.applyTodoTemplate(input, ctx.viewer),
});
