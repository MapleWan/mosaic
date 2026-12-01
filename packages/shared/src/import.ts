import { z } from 'zod';
import { SlugSchema } from './common.js';
import { MAX_POST_CONTENT_LENGTH } from './posts.js';

/** 一次 commit 的正文总上限（字符数）：超过直接 400，避免一次性大 JSON 压垮内存 */
export const IMPORT_COMMIT_MAX_TOTAL_CONTENT_LENGTH = 8_000_000;

/** 导入预览项：由 .md 文件解析出的可编辑草稿 */
export const ImportPreviewItemSchema = z.object({
  tempId: z.string().min(1),
  fileName: z.string().min(1),
  title: z.string().min(1).max(200),
  date: z.string().nullable().optional(),
  summary: z.string().max(500).optional(),
  tags: z.array(z.string()),
  series: z.string().nullable().optional(),
  slug: SlugSchema,
  contentMd: z.string().max(MAX_POST_CONTENT_LENGTH),
  conflict: z.enum(['none', 'duplicate']),
  reason: z.string().optional(),
});
export type ImportPreviewItem = z.infer<typeof ImportPreviewItemSchema>;

/** 预览响应：目标空间 + 解析出的草稿列表（P4 追加，向后兼容） */
export const ImportPreviewResultSchema = z.object({
  spaceId: z.string().min(1),
  items: z.array(ImportPreviewItemSchema),
});
export type ImportPreviewResult = z.infer<typeof ImportPreviewResultSchema>;

/** 提交导入：只提交用户在预览中选中的项 */
export const ImportCommitInputSchema = z
  .object({
    spaceId: z.string().min(1),
    items: z.array(ImportPreviewItemSchema).min(1),
  })
  .superRefine((input, ctx) => {
    const total = input.items.reduce((sum, item) => sum + item.contentMd.length, 0);
    if (total > IMPORT_COMMIT_MAX_TOTAL_CONTENT_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        path: ['items'],
        message: `导入内容总量不能超过 ${IMPORT_COMMIT_MAX_TOTAL_CONTENT_LENGTH} 字符`,
      });
    }
  });
export type ImportCommitInput = z.infer<typeof ImportCommitInputSchema>;

/** 导入结果：可重复执行，重复项计入 skipped 而非 failed */
export const ImportResultSchema = z.object({
  created: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  failed: z.array(
    z.object({
      fileName: z.string(),
      reason: z.string(),
    }),
  ),
});
export type ImportResult = z.infer<typeof ImportResultSchema>;
