import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module.js';
import { KnowledgeController } from './knowledge.controller.js';
import { KnowledgeIndexService } from './knowledge-index.service.js';
import { KnowledgeSearchService } from './knowledge-search.service.js';

/**
 * 知识库（RAG）模块。
 *
 * 依赖方向：只 import LlmModule（拿 EmbeddingClient，不碰凭据）与全局 PrismaModule；
 * 不反向依赖 posts / journal / notes 模块——读源内容直接用 Prisma，避免循环。
 * 被 Posts / Journal / Notes / Import / Agents 模块消费：
 * - 前四者只用 KnowledgeIndexService 的 schedule / removeSource（触发点）；
 * - Agents 只用 KnowledgeSearchService（knowledge.search 工具）。
 * 另提供 REST 检索端点 GET /knowledge/search（AnyAuthGuard 双通道，供 CLI / Web 调用）。
 */
@Module({
  imports: [LlmModule],
  controllers: [KnowledgeController],
  providers: [KnowledgeIndexService, KnowledgeSearchService],
  exports: [KnowledgeIndexService, KnowledgeSearchService],
})
export class KnowledgeModule {}
