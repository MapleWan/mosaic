import { z } from 'zod';
import { MAX_POST_ACTIVITY_ITEMS } from '@maple/shared';
import { defineAgentTool } from './define-agent-tool.js';

/**
 * 文章相关工具。
 *
 * 目前只有一个只读工具：当天在自己空间里动过的文章。
 *
 * 它存在的唯一理由是「生成每日日志」——日志往往要结合当天写了什么文章，
 * 而文章正文很长，全量回给模型既费 token 也容易让模型照抄原文；
 * 这里只给标题、状态与一段短摘录，够模型组织语言就行。
 */
export const postsListActivityTool = defineAgentTool({
  key: 'posts.listActivity',
  title: '当天的文章动态',
  kind: 'read',
  confirm: 'none',
  description:
    '读取当前用户某一天在「自己的空间」里动过的文章：标题、发布状态、更新时间与一段短摘录。' +
    '只含当天有改动的文章（新建或修改），只含自己空间里的文章。' +
    '用户说「今天写了什么」「帮我把今天的文章整理进日志」时用它。' +
    '日期用 YYYY-MM-DD；省略 day 就是今天（服务端按 Asia/Shanghai 判定）。',
  schema: z.object({
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式须为 YYYY-MM-DD')
      .optional(),
    limit: z.number().int().min(1).max(MAX_POST_ACTIVITY_ITEMS).optional(),
  }),
  run: (ctx, input) =>
    ctx.services.posts.listActivity(ctx.viewer, { day: input.day, limit: input.limit }),
});
