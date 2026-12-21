import { z } from 'zod';
import { SlugSchema } from '@maple/shared';
import { defineAgentTool } from './define-agent-tool.js';

/**
 * series.read：读自己空间里某个系列的元信息与文章清单。
 *
 * 用户在系列页（/[space]/series/[slug]）提问时，模型需要知道系列里有哪些篇、
 * 序号怎么排——posts.search 按关键词够不着「按系列组织结构」这件事。
 * 归属口径同 posts.readContent：只限自己拥有的空间，别人的系列与不存在同样 404；
 * 自己的草稿也在列（模型拿 id 后可以 posts.read）。
 */
export const seriesReadTool = defineAgentTool({
  key: 'series.read',
  title: '读取一个系列的目录',
  kind: 'read',
  confirm: 'none',
  // 50 篇条目每条带标题与日期，默认 4000 预算对大系列会截成半截 JSON
  resultCharBudget: 8_000,
  description:
    '读取当前用户自己空间里某个系列（专栏）的名称、简介与文章清单（按系列序号排序，最多 50 篇）：' +
    '每篇给 id、标题、slug、状态与序号。需要 spaceSlug 与 slug 两个字段（来自页面上下文或用户提到的链接）。' +
    '用户问「这个系列都有什么」「下一篇该写什么」「按系列顺序讲讲」时用它；' +
    '要某篇的正文拿结果里的 id 走 posts.read；别人的系列读不到，查不到就如实说。',
  schema: z.object({
    spaceSlug: SlugSchema,
    slug: SlugSchema,
  }),
  run: (ctx, input) => ctx.services.series.read(ctx.viewer, input),
});
