import { z } from 'zod';

// 私人工作台专用。不要复用知识检索的 sourceType（其 memory 属于工具资产）。
export const PERSONAL_TYPES = ['post', 'journal', 'note', 'growth_memory'] as const;
export const PersonalTypeSchema = z.enum(PERSONAL_TYPES);
export type PersonalType = z.infer<typeof PersonalTypeSchema>;
export const PERSONAL_TYPE_NAMES: Record<PersonalType, string> = {
  post: '文章', journal: '日志', note: '便笺', growth_memory: '成长记忆',
};
export const MAX_LINK_TARGETS = 30;
export const PERSONAL_PAGE_SIZE = 16;

export const PersonalRefSchema = z.object({
  type: PersonalTypeSchema,
  id: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),
});
export type PersonalRef = z.infer<typeof PersonalRefSchema>;
export const refKey = ({ type, id }: PersonalRef) => type + ':' + id;
export const PersonalRefsSchema = z.array(PersonalRefSchema).min(1).max(MAX_LINK_TARGETS)
  .refine((items) => new Set(items.map(refKey)).size === items.length, '请勿重复选择同一条记录');

export const PersonalItemSchema = PersonalRefSchema.extend({
  title: z.string(),
  excerpt: z.string(),
  day: z.iso.date(),
  href: z.string().startsWith('/'),
  space: z.string().optional(),
  draft: z.boolean().optional(),
});
export type PersonalItem = z.infer<typeof PersonalItemSchema>;

const recordDate = z.iso.date().refine((day) => day >= '1000-01-01', '日期超出范围');
export const PersonalQuerySchema = z.object({
  q: z.string().trim().max(100).refine((q) => !q.includes('\0')).optional(),
  type: PersonalTypeSchema.optional(),
  from: recordDate.optional(),
  through: recordDate.optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
}).refine((v) => !v.from || !v.through || v.from <= v.through, '请选择正确的日期范围');
export type PersonalQuery = z.infer<typeof PersonalQuerySchema>;
export const PersonalResultsSchema = z.object({ items: z.array(PersonalItemSchema), hasMore: z.boolean() });
export type PersonalResults = z.infer<typeof PersonalResultsSchema>;

export const PersonalLinkSchema = z.object({
  id: z.string(),
  direction: z.enum(['outgoing', 'incoming']),
  item: PersonalItemSchema,
});
export type PersonalLink = z.infer<typeof PersonalLinkSchema>;
export const PersonalLinksSchema = z.object({ links: z.array(PersonalLinkSchema) });
export type PersonalLinks = z.infer<typeof PersonalLinksSchema>;
export const AddLinksSchema = z.object({
  source: PersonalRefSchema, targets: PersonalRefsSchema,
}).refine(({ source, targets }) => targets.every((t) => refKey(t) !== refKey(source)), '不能关联自身');
export type AddLinks = z.infer<typeof AddLinksSchema>;
export const CountLinksSchema = PersonalRefSchema.pick({ type: true });
export type CountLinks = z.infer<typeof CountLinksSchema>;
export const LinkCountsSchema = z.record(z.string(), z.number().int().nonnegative());
export type LinkCounts = z.infer<typeof LinkCountsSchema>;
