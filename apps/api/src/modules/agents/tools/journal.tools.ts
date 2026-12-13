import { z } from 'zod';
import { defineAgentTool } from './define-agent-tool.js';

/**
 * 每日记录相关工具。
 *
 * 本期只有只读的一个：主智能体要靠它回答「我今天记了什么」，
 * 否则它只能凭对话历史猜——那是这类助手最容易翻车的地方。
 */
export const journalGetTodayTool = defineAgentTool({
  key: 'journal.getToday',
  title: '当天的每日记录',
  kind: 'read',
  confirm: 'none',
  description:
    '读取当前用户今天（Asia/Shanghai 口径）的每日记录：正文、待办清单与连续打卡统计。' +
    '凡是问题涉及「我今天/今天记了什么、还有什么没做完、连续打卡多少天」，必须先调用本工具再回答；' +
    '不要凭对话历史或想象编造内容。无需任何入参。',
  // 归属来自 ctx.viewer，因此这里刻意是空对象：模型没有任何方式指定「查谁」
  schema: z.object({}),
  run: (ctx) => ctx.services.journal.getToday(ctx.viewer),
});
