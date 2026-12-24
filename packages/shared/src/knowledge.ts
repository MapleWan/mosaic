import { z } from 'zod';

/**
 * 知识库检索（RAG）契约：智能体工具 knowledge.search 的入参与出参。
 *
 * 口径红线：结果只会出现「当前登录用户自己」的内容（文章 / 每日记录 / 便笺），
 * 可见性与归属收窄在服务端 SQL 内联完成，本契约只描述返回结构。
 */

export const KNOWLEDGE_SOURCE_TYPES = ['post', 'journal', 'note', 'memory'] as const;
export type KnowledgeSourceType = (typeof KNOWLEDGE_SOURCE_TYPES)[number];

/** 查询文本上限：语义检索的 query 不该是一整篇文章 */
export const MAX_KNOWLEDGE_QUERY_CHARS = 100;
/** 返回条数上限与默认值：工具结果要进对话 state，宁少而准 */
export const MAX_KNOWLEDGE_SEARCH_ITEMS = 10;
export const DEFAULT_KNOWLEDGE_SEARCH_LIMIT = 6;
/** 每条命中返回的片段上限（切块本身 ≤800 字，回给模型时再截） */
export const MAX_KNOWLEDGE_SNIPPET_CHARS = 400;

export const KnowledgeSearchInputSchema = z.object({
  q: z.string().trim().min(1).max(MAX_KNOWLEDGE_QUERY_CHARS),
  /** 省略 = 全部来源；只搜特定类型时收窄 */
  sources: z.array(z.enum(KNOWLEDGE_SOURCE_TYPES)).min(1).optional(),
  limit: z.number().int().min(1).max(MAX_KNOWLEDGE_SEARCH_ITEMS).optional(),
});
export type KnowledgeSearchInput = z.infer<typeof KnowledgeSearchInputSchema>;

/** 单条命中：出处信息（url / day / slug）让模型能转述引用并衔接深读工具 */
export const KnowledgeSearchItemDtoSchema = z.object({
  sourceType: z.enum(KNOWLEDGE_SOURCE_TYPES),
  sourceId: z.string(),
  title: z.string(),
  /** 前台可读链接：文章 /spaceSlug/posts/slug，日志 /journal/log，便笺 /journal/notes */
  url: z.string(),
  snippet: z.string(),
  /** 余弦相似度 [0, 1]；关键词降级路径为 null */
  score: z.number().nullable(),
  /** journal 专用：YYYY-MM-DD */
  day: z.string().optional(),
  /** post 专用：衔接 posts.read 的坐标 */
  spaceSlug: z.string().optional(),
  slug: z.string().optional(),
});
export type KnowledgeSearchItemDto = z.infer<typeof KnowledgeSearchItemDtoSchema>;

export const KnowledgeSearchDtoSchema = z.object({
  query: z.string(),
  /** semantic = 走向量；keyword = 降级为子串匹配 */
  mode: z.enum(['semantic', 'keyword']),
  /** mode=keyword 时给模型解释为什么降级（可直接转述给用户） */
  degradedReason: z.string().nullable(),
  items: z.array(KnowledgeSearchItemDtoSchema),
});
export type KnowledgeSearchDto = z.infer<typeof KnowledgeSearchDtoSchema>;
