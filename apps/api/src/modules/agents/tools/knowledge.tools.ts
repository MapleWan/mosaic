import { z } from 'zod';
import {
  KNOWLEDGE_SOURCE_TYPES,
  KnowledgeSearchDtoSchema,
  MAX_KNOWLEDGE_QUERY_CHARS,
  MAX_KNOWLEDGE_SEARCH_ITEMS,
} from '@maple/shared';
import { defineAgentTool } from './define-agent-tool.js';

/**
 * knowledge.search：个人知识库语义检索（只读）。
 *
 * 与 posts.search 的分工：posts.search 是「标题 / 摘要里的子串匹配」，用来定位一篇已知文章；
 * knowledge.search 覆盖文章正文 + 每日记录 + 便笺的分块语义检索，回答「我大概记过 X」这类
 * 只有模糊印象的问题。命中条目带 url / day / slug，模型可以据此衔接 posts.read 深读或转述出处。
 *
 * 权限口径由领域层兜住（SQL 内联 user_id + scope），这里不重复声明收窄逻辑；
 * 未配置向量模型时自动降级为关键词匹配，mode / degradedReason 会如实告诉模型。
 */
export const knowledgeSearchTool = defineAgentTool({
  key: 'knowledge.search',
  title: '检索我的知识库',
  kind: 'read',
  confirm: 'none',
  // 最多 10 条命中、每条片段 400 字，默认 4000 预算会把 JSON 截成半截
  resultCharBudget: 8_000,
  description:
    '在当前用户自己的知识库里做语义检索，覆盖文章正文、每日记录（日志）与便笺，返回出处、片段与相似度。' +
    '用户凭模糊印象找内容时用它——「我之前写过关于 X 的东西」「Y 这事我记录过吗」「查查我的笔记里怎么说的」。' +
    '想按标题定位一篇文章用 posts.search；想按日期回顾用 journal.getDay / journal.getTimeline，它们更准。' +
    'sources 可收窄到 post / journal / note，省略 = 全部。' +
    '结果里 mode=keyword 表示当前没有可用的向量模型、已降级为关键词匹配，转述时可以提一句。' +
    '命中多条时按相似度列出候选让用户确认，不要自己猜是哪一个；命中为空就如实说没记录过，不要编造。',
  schema: z.object({
    q: z.string().trim().min(1).max(MAX_KNOWLEDGE_QUERY_CHARS),
    sources: z.array(z.enum(KNOWLEDGE_SOURCE_TYPES)).min(1).optional(),
    limit: z.number().int().min(1).max(MAX_KNOWLEDGE_SEARCH_ITEMS).optional(),
  }),
  run: (ctx, input) => ctx.services.knowledge.search(ctx.viewer, input),
  // 引用卡载荷：命中条目本身就是摘要级字段（标题 / 链接 / ≤400 字片段），直接给用户看；
  // 命中是块级的，同一来源可能出好几条 —— 按来源去重只留最相关的一条，引用卡不重复刷屏；
  // 无命中不发载荷 —— 没有出处的空卡组只会占地方，「没记录过」由模型在正文里说
  resultPayload: (data) => {
    const parsed = KnowledgeSearchDtoSchema.safeParse(data);
    if (!parsed.success || parsed.data.items.length === 0) {
      return null;
    }
    const { query, mode, degradedReason } = parsed.data;
    const seen = new Set<string>();
    const items = parsed.data.items.filter((item) => {
      const key = `${item.sourceType}:${item.sourceId}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
    return { kind: 'knowledge-citations', query, mode, degradedReason, items };
  },
});
