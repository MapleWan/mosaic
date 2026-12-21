import { z } from 'zod';
import {
  MAX_AGENT_POST_CONTENT_CHARS,
  MAX_POST_ACTIVITY_ITEMS,
  MAX_POST_LIST_ITEMS,
  MAX_POST_SEARCH_ITEMS,
  SlugSchema,
} from '@maple/shared';
import { defineAgentTool } from './define-agent-tool.js';

/**
 * 文章相关工具（全部只读）。
 *
 * 三个工具是一条链，各管一段：
 * - posts.listActivity：当天在自己空间里动过的文章。它存在的理由是「生成每日日志」——
 *   日志往往要结合当天写了什么文章，而文章正文很长，全量回给模型既费 token
 *   也容易让模型照抄原文；这里只给标题、状态与一段短摘录，够模型组织语言就行。
 * - posts.search：用户只给了标题 / 主题词时，先把它候选捞出来（listActivity 只看当天，
 *   上周写的那篇它根本看不见）。
 * - posts.read：拿到 id / slug 后再读正文，让「改第二节」「文里怎么说的」有事实来源。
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

/**
 * posts.search：按标题 / 摘要关键词定位文章。
 *
 * 它是 posts.read 的前置：没有 id / slug 时模型只能靠当天动态猜，用户说的
 * 「我那篇讲 X 的」如果是上周写的就根本找不到。
 * 只搜自己的空间（与 readContent 同口径），否则会搜出一堆读不到的候选。
 */
export const postsSearchTool = defineAgentTool({
  key: 'posts.search',
  title: '按标题找自己的文章',
  kind: 'read',
  confirm: 'none',
  // 20 条候选每条带一段 160 字摘录，默认 4000 预算会把列表截成半截 JSON
  resultCharBudget: 8_000,
  description:
    '用关键词在当前用户自己的空间里搜文章标题与摘要，返回 id、slug、所在空间、状态与一段短摘录（最多 20 条，按最近修改排序）。' +
    '用户只说了标题或主题词、没给链接时先用它定位，再用 posts.read 读正文。' +
    '命中多条时把候选列出来让用户选，不要自己猜是哪一篇；命中很多时把关键词说得更具体。' +
    '这是子串匹配不是全站全文检索，按正文内容找文章它做不了。',
  schema: z.object({
    q: z.string().trim().min(1).max(50),
    spaceSlug: SlugSchema.optional(),
    limit: z.number().int().min(1).max(MAX_POST_SEARCH_ITEMS).optional(),
  }),
  run: (ctx, input) => ctx.services.posts.search(ctx.viewer, input),
});

/**
 * posts.list：列自己空间里的文章（可不限定空间，可按标签收窄）。
 *
 * 它填的是 search / listActivity 都盖不到的盲区：用户在空间首页 / 标签页提问时，
 * 既没有关键词也不是「今天动过的」，需要的恰恰是「这个空间 / 这个标签下有什么」。
 * 与页面上下文里的 spaceSlug / tag 直接对得上。
 */
export const postsListTool = defineAgentTool({
  key: 'posts.list',
  title: '列出自己空间里的文章',
  kind: 'read',
  confirm: 'none',
  // 30 条带 excerpt 的列表，默认 4000 预算会把 JSON 截成半截（口径同 posts.search）
  resultCharBudget: 10_000,
  description:
    '列出当前用户自己空间里的文章（按最近更新排序，最多 30 条）：id、slug、所在空间、状态与短摘录。' +
    'spaceSlug 可收窄到某一个空间（省略 = 全部自有空间），tag 可按标签 slug 收窄。' +
    '用户问「这个空间/这个标签下写了哪些」「最近都在改什么」或需要先看全貌再定位某篇时用它；' +
    '有明确标题/主题词用 posts.search，要正文拿 id 走 posts.read。',
  schema: z.object({
    spaceSlug: SlugSchema.optional(),
    tag: z.string().trim().min(1).max(50).optional(),
    limit: z.number().int().min(1).max(MAX_POST_LIST_ITEMS).optional(),
  }),
  run: (ctx, input) => ctx.services.posts.list(ctx.viewer, input),
});

/**
 * posts.read：深读某一篇的正文。
 *
 * 为什么不是一次把全文倒出来：工具结果是进对话 state 的，管家的上下文上限只有
 * 24000 字，一次全量很容易把同轮其它事实挤出去。所以按字符窗口切片，把 nextFrom
 * 游标交回模型自己推进 —— 它比任何人都清楚自己要读到哪。
 */
export const postsReadContentTool = defineAgentTool({
  key: 'posts.read',
  title: '读取一篇文章的正文',
  kind: 'read',
  confirm: 'none',
  // 正文窗口最大 8000 字，默认的 4000 结果预算会把 JSON 截在正文中间
  resultCharBudget: MAX_AGENT_POST_CONTENT_CHARS + 2_000,
  description:
    '读取当前用户自己空间里某一篇文章的正文（Markdown 原文）。需要 postId，或者 spaceSlug 与 slug 两个字段。' +
    '正文可能很长，一次只回一个字符窗口：结果里的 nextFrom 不为 null 表示后面还有，' +
    '想接着读就带 from=nextFrom 再调一次；只想看开头就不要重复调用。' +
    '用户说「这篇具体写了什么」「改第二节」「照着原文续写」「文里是怎么说 X 的」时用它；' +
    '手里没有 id / slug 时先用 posts.search 定位，只是想知道当天动了哪几篇文章时用 posts.listActivity。',
  schema: z.object({
    postId: z.string().min(1).optional(),
    spaceSlug: SlugSchema.optional(),
    slug: SlugSchema.optional(),
    from: z.number().int().min(0).optional(),
    maxChars: z.number().int().min(1).max(MAX_AGENT_POST_CONTENT_CHARS).optional(),
  }),
  run: (ctx, input) =>
    ctx.services.posts.readContent(
      ctx.viewer,
      { postId: input.postId, spaceSlug: input.spaceSlug, slug: input.slug },
      { from: input.from, maxChars: input.maxChars },
    ),
});
