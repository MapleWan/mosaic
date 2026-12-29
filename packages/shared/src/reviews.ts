import { z } from 'zod';
import { DateTimeStringSchema } from './common.js';
import { DayStringSchema, MAX_TODO_TEXT_LENGTH } from './journal.js';

export const ReviewQuerySchema = z.object({ day: DayStringSchema.optional() });
export type ReviewQuery = z.infer<typeof ReviewQuerySchema>;

export const ReviewWeekSchema = z.object({ weekStart: DayStringSchema });
export type ReviewWeek = z.infer<typeof ReviewWeekSchema>;

const suggestion = z.string().trim().min(1).max(MAX_TODO_TEXT_LENGTH);
export const AdoptReviewActionSchema = ReviewWeekSchema.extend({
  suggestion,
  day: DayStringSchema,
});
export type AdoptReviewAction = z.infer<typeof AdoptReviewActionSchema>;

// 引用由服务端从本周原始记录映射。链接、摘录和统计数字均不接受模型回填。
const ReviewSourceSchema = z.object({
  kind: z.enum(['log', 'todos', 'note', 'post', 'checkin']),
  day: DayStringSchema,
  excerpt: z.string(),
  href: z.string().startsWith('/'),
});
export type ReviewSource = z.infer<typeof ReviewSourceSchema>;

export const ReviewReportSchema = z.object({
  summary: z.string().trim().min(1).max(800),
  insights: z.array(z.object({
    title: z.string().trim().min(1).max(80),
    detail: z.string().trim().min(1).max(500),
    sources: z.array(ReviewSourceSchema).min(1).max(3),
  })).max(3),
  suggestions: z.array(suggestion).min(1).max(3),
});
export type ReviewReport = z.infer<typeof ReviewReportSchema>;

const ReviewActionSchema = z.object({
  suggestion,
  day: DayStringSchema,
  todo: z.object({ id: z.string(), text: z.string(), done: z.boolean() }).nullable(),
});
export type ReviewAction = z.infer<typeof ReviewActionSchema>;

const count = z.number().int().nonnegative();
export const WeeklyReviewDtoSchema = z.object({
  weekStart: DayStringSchema,
  today: DayStringSchema,
  days: z.array(z.object({
    day: DayStringSchema,
    checkedIn: z.boolean(),
    hasLog: z.boolean(),
    done: count,
    total: count,
  })).length(7),
  stats: z.object({
    done: count, total: count, logs: count, checkins: count, notes: count, posts: count,
  }),
  ai: z.enum(['disabled', 'unconfigured', 'ready']),
  generatedAt: DateTimeStringSchema.nullable(),
  changed: z.boolean(),
  report: ReviewReportSchema.nullable(),
  actions: z.array(ReviewActionSchema),
  previousActions: z.array(ReviewActionSchema),
});
export type WeeklyReviewDto = z.infer<typeof WeeklyReviewDtoSchema>;
