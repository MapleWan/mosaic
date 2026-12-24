/**
 * 知识库语义检索 REST 端点。
 *
 * 此前 knowledge.search 只作为智能体工具存在（AgentsModule 内部调用
 * KnowledgeSearchService.searchForAgent），没有 HTTP 入口；
 * CLI 的 `mosaic knowledge search` 需要一个 REST 端点——本控制器补齐，
 * 响应结构与 KnowledgeSearchDtoSchema 完全一致（与 agent 工具同一形状）。
 *
 * 认证：AnyAuthGuard 双通道——CLI 走 PAT Bearer（msc_ 前缀，免 CSRF），
 * Web 前端走会话 cookie（全局 CsrfGuard 照常校验）。
 * 权限红线不变：KnowledgeSearchService 内部 SQL 内联 user_id 收窄，
 * 检索方恒等于内容所有者。
 */

import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import {
  KNOWLEDGE_SOURCE_TYPES,
  MAX_KNOWLEDGE_QUERY_CHARS,
  MAX_KNOWLEDGE_SEARCH_ITEMS,
  type KnowledgeSearchDto,
  type Viewer,
} from '@maple/shared';
import { AnyAuthGuard } from '../../common/auth/any-auth.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { KnowledgeSearchService } from './knowledge-search.service.js';

/**
 * GET /knowledge/search 的 HTTP 查询入参：query string 里 sources 用逗号分隔、
 * limit 需要强转；字段语义与 shared 的 KnowledgeSearchInputSchema 一致。
 */
const KnowledgeSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(MAX_KNOWLEDGE_QUERY_CHARS),
  sources: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((item) => item.trim())
            .filter((item) => item.length > 0)
        : undefined,
    )
    .pipe(z.array(z.enum(KNOWLEDGE_SOURCE_TYPES)).min(1).optional()),
  limit: z.coerce.number().int().min(1).max(MAX_KNOWLEDGE_SEARCH_ITEMS).optional(),
});

type KnowledgeSearchQuery = z.infer<typeof KnowledgeSearchQuerySchema>;

@Controller('knowledge')
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeSearchService) {}

  /** 知识库语义检索：语义优先，降级关键词；只返回当前访问者自己的内容 */
  @Get('search')
  @UseGuards(AnyAuthGuard)
  search(
    @Query(new ZodValidationPipe(KnowledgeSearchQuerySchema)) query: KnowledgeSearchQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<KnowledgeSearchDto> {
    return this.knowledge.searchForAgent(viewer, {
      q: query.q,
      ...(query.sources ? { sources: query.sources } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
    });
  }
}
