import { z } from 'zod';
import { DateTimeStringSchema, PaginationQuerySchema, paginatedSchema } from './common.js';

/**
 * 每日记录（Journal）：按用户隔离的私密工作台。
 *
 * - 一个自然日一行 DailyEntry（时间线上的一个节点），其下挂当日待办 TodoItem；
 * - 待办可带当天内的起止时刻（HH:mm，不跳天）；同一时间段允许有多条并行；
 * - 打卡是每日一次的显式动作，连续天数由服务端按 Asia/Shanghai 口径计算；
 * - 模板 DailyTemplate 每用户各自管理，isDefault 用于新建当日记录时预填；
 * - 待办模板 DailyTodoTemplate 是「每天固定要做的事」清单，同样每用户多份，
 *   条目可带时间段，套用时追加到当天（文本与时间段都相同的未完成项自动跳过）。
 * 全部数据以 userId = viewer.user.id 隔离，本期不做公开 / 分享。
 */

/** 日历日字符串 YYYY-MM-DD；是否真实存在（如 2 月 30 日）由服务端 parseDay 判定 */
export const DayStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式须为 YYYY-MM-DD');
export type DayString = z.infer<typeof DayStringSchema>;

/** 当天内的时刻 HH:mm（00:00–23:59）；待办不跳天，所以只存时刻不存日期 */
export const TimeStringSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式须为 HH:mm');
export type TimeString = z.infer<typeof TimeStringSchema>;

export type TimeRange = { startTime?: string | null; endTime?: string | null };

/** 结束时刻不得早于开始时刻；HH:mm 的字典序即时间序（都在当天内） */
export function isValidTimeRange(range: TimeRange): boolean {
  return !range.startTime || !range.endTime || range.endTime >= range.startTime;
}

const TIME_RANGE_ISSUE = { message: '结束时刻不能早于开始时刻', path: ['endTime'] };

/** 单日正文上限（字符数）：足够覆盖模板化的长日志，超过返回 400 */
export const MAX_JOURNAL_CONTENT_LENGTH = 200_000;

/** 单日待办条数上限：防止一次提交塞爆当天列表 */
export const MAX_TODOS_PER_DAY = 200;

/** 单条待办文本上限 */
export const MAX_TODO_TEXT_LENGTH = 500;

/** 模板名称上限 */
export const MAX_TEMPLATE_NAME_LENGTH = 100;

/** 单个待办模板最多容纳多少条固定待办 */
export const MAX_TODO_TEMPLATE_ITEMS = 100;

/** 待办 */
export const TodoItemDtoSchema = z.object({
  id: z.string(),
  text: z.string(),
  done: z.boolean(),
  doneAt: DateTimeStringSchema.nullable().optional(),
  sortOrder: z.number().int(),
  /** 当天内的开始时刻 HH:mm；未排时间时为 null */
  startTime: TimeStringSchema.nullable().optional(),
  /** 当天内的结束时刻 HH:mm；可以只填开始时刻 */
  endTime: TimeStringSchema.nullable().optional(),
});
export type TodoItemDto = z.infer<typeof TodoItemDtoSchema>;

/** 某一天的记录：正文 + 打卡 + 当日待办 */
export const DailyEntryDtoSchema = z.object({
  id: z.string(),
  day: DayStringSchema,
  contentMd: z.string(),
  checkedIn: z.boolean(),
  updatedAt: DateTimeStringSchema,
  /** 套用过哪个模板（仅作溯源）；模板删除后置空 */
  templateId: z.string().nullable().optional(),
  todos: z.array(TodoItemDtoSchema),
});
export type DailyEntryDto = z.infer<typeof DailyEntryDtoSchema>;

/** 某一天的记录（当天还没写过任何东西时 entry 为 null）；时间轴按天回看用 */
export const JournalDayDtoSchema = z.object({
  day: DayStringSchema,
  entry: DailyEntryDtoSchema.nullable(),
});
export type JournalDayDto = z.infer<typeof JournalDayDtoSchema>;

/** 时间线分页：按 day 倒序 */
export const JournalTimelineDtoSchema = paginatedSchema(DailyEntryDtoSchema);
export type JournalTimelineDto = z.infer<typeof JournalTimelineDtoSchema>;

/** 统计：连续打卡与今日待办进度 */
export const JournalStatsDtoSchema = z.object({
  currentStreak: z.number().int().nonnegative(),
  longestStreak: z.number().int().nonnegative(),
  totalDays: z.number().int().nonnegative(),
  todosDoneToday: z.number().int().nonnegative(),
  todosOpenToday: z.number().int().nonnegative(),
});
export type JournalStatsDto = z.infer<typeof JournalStatsDtoSchema>;

/**
 * 工作台首屏：今天 + 统计。
 * today 由服务端按 Asia/Shanghai 给出，客户端一律用它，避免两端时区漂移。
 */
export const JournalTodayDtoSchema = z.object({
  today: DayStringSchema,
  entry: DailyEntryDtoSchema.nullable(),
  stats: JournalStatsDtoSchema,
});
export type JournalTodayDto = z.infer<typeof JournalTodayDtoSchema>;

/** 打卡结果：受影响那天的记录 + 重算后的统计（连续天数即时刷新，无需再取一次 today） */
export const CheckinResultDtoSchema = z.object({
  entry: DailyEntryDtoSchema,
  stats: JournalStatsDtoSchema,
});
export type CheckinResultDto = z.infer<typeof CheckinResultDtoSchema>;

/** 每日模板 */
export const DailyTemplateDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  contentMd: z.string(),
  isDefault: z.boolean(),
});
export type DailyTemplateDto = z.infer<typeof DailyTemplateDtoSchema>;

/**
 * 每日待办模板：一组每天固定要做的待办（如「工作日」「周末」各一份）。
 * 条目可带当天内的起止时刻，套用时连同时间一起写入当天，不携带完成状态。
 */
export const DailyTodoTemplateItemSchema = z
  .object({
    text: z.string().min(1).max(MAX_TODO_TEXT_LENGTH),
    startTime: TimeStringSchema.nullable().optional(),
    endTime: TimeStringSchema.nullable().optional(),
  })
  .refine(isValidTimeRange, TIME_RANGE_ISSUE);
export type DailyTodoTemplateItem = z.infer<typeof DailyTodoTemplateItemSchema>;

export const DailyTodoTemplateDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  items: z.array(DailyTodoTemplateItemSchema),
  isDefault: z.boolean(),
});
export type DailyTodoTemplateDto = z.infer<typeof DailyTodoTemplateDtoSchema>;

/** 保存当日正文（upsert）。正文允许空串，表示清空当天记录 */
export const SaveDayInputSchema = z.object({
  contentMd: z.string().max(MAX_JOURNAL_CONTENT_LENGTH),
  /** 浏览器上次确认的正文。其他窗口已保存新内容时拒绝旧版本覆盖。 */
  previousContentMd: z.string().max(MAX_JOURNAL_CONTENT_LENGTH).optional(),
});
export type SaveDayInput = z.infer<typeof SaveDayInputSchema>;

/** 打卡 / 取消打卡 */
export const CheckinInputSchema = z.object({
  checkedIn: z.boolean(),
});
export type CheckinInput = z.infer<typeof CheckinInputSchema>;

/** 把某个模板套用到某一天（覆盖写入当天正文） */
export const ApplyTemplateInputSchema = z.object({
  day: DayStringSchema,
  templateId: z.string().min(1),
  previousContentMd: z.string().max(MAX_JOURNAL_CONTENT_LENGTH).optional(),
});
export type ApplyTemplateInput = z.infer<typeof ApplyTemplateInputSchema>;

/** 把某个待办模板追加套用到某一天（不覆盖当天已有待办） */
export const ApplyTodoTemplateInputSchema = z.object({
  day: DayStringSchema,
  templateId: z.string().min(1),
});
export type ApplyTodoTemplateInput = z.infer<typeof ApplyTodoTemplateInputSchema>;

/** 套用待办模板结果：受影响那天的记录 + 实际新增 / 跳过的条数 */
export const ApplyTodoTemplateResultDtoSchema = z.object({
  entry: DailyEntryDtoSchema,
  added: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});
export type ApplyTodoTemplateResultDto = z.infer<typeof ApplyTodoTemplateResultDtoSchema>;

/** 单次批量新建待办的条数上限（智能体提案 / 批量入口用，单日总量仍受 MAX_TODOS_PER_DAY 约束） */
export const MAX_TODOS_PER_BATCH = 50;

/**
 * 批量新建待办的单条入参：在模板条目基础上可带完成状态。
 * done=true 表示「建即完成」（doneAt 由服务端写入）；
 * 模板条目仍用 DailyTodoTemplateItemSchema，不携带完成状态。
 */
export const CreateTodosItemSchema = z
  .object({
    text: z.string().min(1).max(MAX_TODO_TEXT_LENGTH),
    startTime: TimeStringSchema.nullable().optional(),
    endTime: TimeStringSchema.nullable().optional(),
    done: z.boolean().optional(),
  })
  .refine(isValidTimeRange, TIME_RANGE_ISSUE);
export type CreateTodosItem = z.infer<typeof CreateTodosItemSchema>;

/**
 * 批量新建待办：追加到某一天，语义与套用待办模板一致
 * （文本与时间段都相同的未完成项自动跳过，不覆盖当天已有待办）。
 */
export const CreateTodosInputSchema = z.object({
  day: DayStringSchema,
  items: z.array(CreateTodosItemSchema).min(1).max(MAX_TODOS_PER_BATCH),
});
export type CreateTodosInput = z.infer<typeof CreateTodosInputSchema>;

/** 批量新建待办结果：受影响那天的记录 + 实际新增 / 跳过的条数 */
export const CreateTodosResultDtoSchema = z.object({
  entry: DailyEntryDtoSchema,
  added: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});
export type CreateTodosResultDto = z.infer<typeof CreateTodosResultDtoSchema>;

/** 新建待办：挂在某一天下（服务端需要时先 upsert 当日记录）；时间段可留空 */
export const CreateTodoInputSchema = z
  .object({
    day: DayStringSchema,
    text: z.string().min(1).max(MAX_TODO_TEXT_LENGTH),
    startTime: TimeStringSchema.nullable().optional(),
    endTime: TimeStringSchema.nullable().optional(),
  })
  .refine(isValidTimeRange, TIME_RANGE_ISSUE);
export type CreateTodoInput = z.infer<typeof CreateTodoInputSchema>;

/**
 * 更新待办：字段全可选，语义「未提供 = 不修改」。
 * 基座不带默认值，.partial() 不会注入未提交字段（zod v4 的 .default 坑见 posts.ts）。
 * 时间区间的完整性由服务端拿合并后的值再校验一次（只改一端时也能拦住）。
 */
const TodoInputFieldsSchema = z.object({
  text: z.string().min(1).max(MAX_TODO_TEXT_LENGTH),
  done: z.boolean(),
  sortOrder: z.number().int().min(0).max(100_000),
  startTime: TimeStringSchema.nullable(),
  endTime: TimeStringSchema.nullable(),
});
export const UpdateTodoInputSchema = TodoInputFieldsSchema.partial().refine(
  isValidTimeRange,
  TIME_RANGE_ISSUE,
);
export type UpdateTodoInput = z.infer<typeof UpdateTodoInputSchema>;

/** 新建模板 */
export const CreateTemplateInputSchema = z.object({
  name: z.string().min(1).max(MAX_TEMPLATE_NAME_LENGTH),
  contentMd: z.string().max(MAX_JOURNAL_CONTENT_LENGTH),
});
export type CreateTemplateInput = z.infer<typeof CreateTemplateInputSchema>;

/** 更新模板：全可选；isDefault=true 时服务端在事务内清除其它默认 */
const TemplateInputFieldsSchema = z.object({
  name: z.string().min(1).max(MAX_TEMPLATE_NAME_LENGTH),
  contentMd: z.string().max(MAX_JOURNAL_CONTENT_LENGTH),
  isDefault: z.boolean(),
});
export const UpdateTemplateInputSchema = TemplateInputFieldsSchema.partial();
export type UpdateTemplateInput = z.infer<typeof UpdateTemplateInputSchema>;

/** 新建待办模板：items 为固定待办条目（顺序即套用顺序），条目可带时间段 */
export const CreateTodoTemplateInputSchema = z.object({
  name: z.string().min(1).max(MAX_TEMPLATE_NAME_LENGTH),
  items: z.array(DailyTodoTemplateItemSchema).max(MAX_TODO_TEMPLATE_ITEMS),
});
export type CreateTodoTemplateInput = z.infer<typeof CreateTodoTemplateInputSchema>;

/** 更新待办模板：全可选；isDefault=true 时服务端在事务内清除其它默认 */
const TodoTemplateInputFieldsSchema = z.object({
  name: z.string().min(1).max(MAX_TEMPLATE_NAME_LENGTH),
  items: z.array(DailyTodoTemplateItemSchema).max(MAX_TODO_TEMPLATE_ITEMS),
  isDefault: z.boolean(),
});
export const UpdateTodoTemplateInputSchema = TodoTemplateInputFieldsSchema.partial();
export type UpdateTodoTemplateInput = z.infer<typeof UpdateTodoTemplateInputSchema>;

/** 时间线查询：分页（pageSize 上限沿用 PaginationQuerySchema 的 50） */
export const JournalTimelineQuerySchema = PaginationQuerySchema;
export type JournalTimelineQuery = z.infer<typeof JournalTimelineQuerySchema>;

/** 内置模板预设：用户可一键复制成自己的模板 */
export const JOURNAL_TEMPLATE_PRESETS: readonly { name: string; contentMd: string }[] = [
  {
    name: '日计划与复盘',
    contentMd: [
      '## 今日计划',
      '',
      '- ',
      '',
      '## 进展',
      '',
      '',
      '',
      '## 问题 / 卡点',
      '',
      '',
      '',
      '## 明日安排',
      '',
      '- ',
      '',
    ].join('\n'),
  },
  {
    name: '晨间日记',
    contentMd: [
      '## 今日三件事',
      '',
      '1. ',
      '2. ',
      '3. ',
      '',
      '## 状态',
      '',
      '',
      '',
      '## 一句话提醒自己',
      '',
      '',
    ].join('\n'),
  },
  {
    name: '晚间复盘',
    contentMd: [
      '## 今天做成了什么',
      '',
      '',
      '',
      '## 学到了什么',
      '',
      '',
      '',
      '## 明天最重要的一件事',
      '',
      '',
    ].join('\n'),
  },
];
