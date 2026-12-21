import { z } from 'zod';
import { DateTimeStringSchema } from './common.js';

/**
 * 便笺（Notes）：按用户隔离的速记内容，不属于任何一个自然日。
 *
 * - 与 DailyEntry 的分工：日志/待办挂在某一天、进时间轴；便笺只负责「接住念头」，
 *   回看入口在 /journal/notes，全局速记浮层随时可写；
 * - color 是纸色标记（7 档），存字符串不建 enum，后续加色免迁移；脏值读取时回落 plain；
 * - pinned 只影响排序（置顶优先），没有第三种状态；
 * - 数据以 userId = viewer.user.id 隔离，本期不做公开 / 分享。
 */

/** 纸色档位；顺序即筛选 chips 的展示顺序 */
export const NOTE_COLORS = ['plain', 'amber', 'mint', 'sky', 'violet', 'rose', 'moss'] as const;
export const NoteColorSchema = z.enum(NOTE_COLORS);
export type NoteColor = z.infer<typeof NoteColorSchema>;

/** 纸色的中文名（前端色板 title / 筛选 chips 用） */
export const NOTE_COLOR_LABELS: Record<NoteColor, string> = {
  plain: '素白',
  amber: '纸黄',
  mint: '薄荷',
  sky: '天青',
  violet: '藤紫',
  rose: '绯粉',
  moss: '苔绿',
};

/** 单张便笺正文上限：便笺的价值在轻，写长内容请去日志或文章 */
export const MAX_NOTE_CONTENT_LENGTH = 2_000;

/** 每用户便笺总量上限：防止速记变成无底洞知识库 */
export const MAX_NOTES_PER_USER = 500;

/** 单张便笺 */
export const StickyNoteDtoSchema = z.object({
  id: z.string(),
  content: z.string(),
  color: NoteColorSchema,
  pinned: z.boolean(),
  createdAt: DateTimeStringSchema,
  updatedAt: DateTimeStringSchema,
});
export type StickyNoteDto = z.infer<typeof StickyNoteDtoSchema>;

/** 单日活动查询里一次最多回多少条（智能体生成日志用，不需要翻页；口径同 posts） */
export const MAX_NOTE_ACTIVITY_ITEMS = 30;

/**
 * 某一天的便笺活动（智能体生成每日日志的素材）：
 * 只含当前用户当天新增或编辑过的便笺。摘录只供快速选材，需要原文时用 notes.read
 * 按 id 深读（单张正文上限 MAX_NOTE_CONTENT_LENGTH，一次给完，不用窗口游标）。
 */
export const NoteActivityItemDtoSchema = z.object({
  id: z.string(),
  /** 正文压平空白后的短摘录（最长 160 字），仅供模型快速判断；要原文拿 id 走 notes.read */
  excerpt: z.string(),
  pinned: z.boolean(),
  /** true = 当天新建；false = 更早创建、当天编辑过 */
  createdToday: z.boolean(),
  createdAt: DateTimeStringSchema,
  updatedAt: DateTimeStringSchema,
});
export type NoteActivityItemDto = z.infer<typeof NoteActivityItemDtoSchema>;

export const NoteActivityDtoSchema = z.object({
  /** 统计口径的日历日 YYYY-MM-DD（Asia/Shanghai，服务端给出） */
  day: z.string(),
  items: z.array(NoteActivityItemDtoSchema),
});
export type NoteActivityDto = z.infer<typeof NoteActivityDtoSchema>;

/** 新建便笺：正文去空格后不得为空；color 缺省为 plain */
export const CreateNoteInputSchema = z.object({
  content: z.string().min(1).max(MAX_NOTE_CONTENT_LENGTH),
  color: NoteColorSchema.optional(),
  pinned: z.boolean().optional(),
});
export type CreateNoteInput = z.infer<typeof CreateNoteInputSchema>;

/** 更新便笺：字段全可选，语义「未提供 = 不修改」（同 journal 的 PATCH 口径） */
const NoteInputFieldsSchema = z.object({
  content: z.string().min(1).max(MAX_NOTE_CONTENT_LENGTH),
  color: NoteColorSchema,
  pinned: z.boolean(),
});
export const UpdateNoteInputSchema = NoteInputFieldsSchema.partial();
export type UpdateNoteInput = z.infer<typeof UpdateNoteInputSchema>;
