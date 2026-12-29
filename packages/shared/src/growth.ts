import { z } from 'zod';
import { DayStringSchema } from './journal.js';
import { DateTimeStringSchema } from './common.js';

const line = z.string().trim().min(1).max(160);
const text = z.string().trim().min(1).max(1200);
const amount = z.number().int().min(0).max(1_000_000);
const date = z.iso.date().refine((s) => s >= '1000-01-01');

export const GrowthDataSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('memory'), title: line, body: text, share: z.boolean(),
    source: z.enum(['manual', 'week', 'trend', 'decision']),
    weeks: z.array(date).max(12),
  }),
  z.object({
    kind: z.literal('goal'), title: line, target: amount.min(1), unit: line.max(16),
    deadline: date, share: z.boolean(),
    updates: z.array(z.object({ day: date, value: amount, note: z.string().trim().max(250) })).max(500),
  }),
  z.object({
    kind: z.literal('decision'), title: line, reason: text, expected: text,
    risk: z.string().trim().max(1200), reviewDay: date,
    result: z.object({
      day: date, outcome: text, lesson: text,
      verdict: z.enum(['met', 'partial', 'missed']),
    }).nullable(),
  }),
]);
export type GrowthData = z.infer<typeof GrowthDataSchema>;
export type GrowthGoal = Extract<GrowthData, { kind: 'goal' }>;
export type GrowthDecision = Extract<GrowthData, { kind: 'decision' }>;
export const GrowthRecordSchema = z.object({
  id: z.string(), version: z.number().int().positive(), createdAt: DateTimeStringSchema, data: GrowthDataSchema,
});
export type GrowthRecord = z.infer<typeof GrowthRecordSchema>;
export const GrowthListSchema = z.object({ today: DayStringSchema, records: z.array(GrowthRecordSchema) });
export type GrowthList = z.infer<typeof GrowthListSchema>;
export const GrowthEditSchema = GrowthRecordSchema.pick({ version: true, data: true });
export type GrowthEdit = z.infer<typeof GrowthEditSchema>;

export const TrendQuerySchema = z.object({
  span: z.enum(['4', '8', '12']), end: date.optional(),
});
export type TrendQuery = z.infer<typeof TrendQuerySchema>;
const count = z.number().int().nonnegative();
const totals = z.object({
  total: count, done: count, logs: count, checkins: count, adopted: count, followed: count, removed: count,
});
export type TrendTotals = z.infer<typeof totals>;
export const TrendInsightSchema = z.object({
  title: line, detail: text, weeks: z.array(date).min(1).max(12),
});
export type TrendInsight = z.infer<typeof TrendInsightSchema>;
export const TrendReportSchema = z.object({
  summary: text, insights: z.array(TrendInsightSchema).max(4),
});
export type TrendReport = z.infer<typeof TrendReportSchema>;
export const TrendsSchema = z.object({
  start: date, end: date, latest: date,
  weeks: z.array(totals.extend({ start: date, summary: z.string().nullable() })),
  current: totals, previous: totals, observations: z.array(TrendInsightSchema),
  ai: z.enum(['disabled', 'unconfigured', 'ready']),
});
export type Trends = z.infer<typeof TrendsSchema>;

export function goalValue(goal: GrowthGoal) {
  return goal.updates.at(-1)?.value ?? 0;
}
