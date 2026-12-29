import { Module } from '@nestjs/common';
import { ImagesModule } from '../images/images.module.js';
import { JournalModule } from '../journal/journal.module.js';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { LlmModule } from '../llm/llm.module.js';
import { NotesModule } from '../notes/notes.module.js';
import { PostsModule } from '../posts/posts.module.js';
import { SeriesModule } from '../series/series.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { AgentsController } from './agents.controller.js';
import { AgentBudgetController } from './agent-budget.controller.js';
import { AgentsEnabledGuard } from './agents-enabled.guard.js';
import { AgentsService } from './agents.service.js';
import { MentionSuggestService } from './mention-suggest.service.js';
import { ReviewsController } from './reviews/reviews.controller.js';
import { GrowthService } from './reviews/growth.service.js';
import { ReviewsService } from './reviews/reviews.service.js';
import { AgentContextFactory } from './runtime/agent-context.js';
import { AgentRunner } from './runtime/agent-runner.js';
import { AuditService } from './runtime/audit.service.js';
import { AgentCheckpointerService } from './runtime/checkpointer.js';
import { ProposalExecutor } from './runtime/proposal-executor.js';

/**
 * 智能体模块。
 *
 * 依赖方向是单向的：`llm` 提供模型工厂（ agents 永远不碰 apiKeyCipher ），
 * `journal` 提供领域服务（工具复用同一套归属收窄逻辑，不另开数据访问路径），
 * `settings` 提供站点总开关。本模块不导出任何东西 —— 它是这条依赖链的叶子。
 *
 * `images` 只用来把提问里的图片落成私有图片库记录（会话回放要读它），
 * 不另开一套对象存储路径。
 *
 * `posts` 只被用来读「当天动过的文章」（生成每日日志的素材），
 * 走的仍然是 PostsService 里现成的归属收窄，不另开数据访问路径。
 *
 * `notes` 同理，只被用来读「当天新增或编辑过的便笺」（同样是日志素材）与单张全文，
 * 复用 NotesService 的归属收窄。
 *
 * `series` 只被用来读自己空间里某个系列的目录（series.read 工具），
 * 复用 SeriesService 的归属口径，不碰它的写接口。
 *
 * `knowledge` 只被用来把 knowledge.search 工具接到 KnowledgeSearchService，
 * 归属与权限收窄都在该服务的 SQL 内联完成，本模块不碰凭据也不碰索引写入。
 *
 * `PrismaService` 来自全局的 PrismaModule，不必在此声明。
 */
@Module({
  imports: [LlmModule, JournalModule, PostsModule, NotesModule, SeriesModule, KnowledgeModule, SettingsModule, ImagesModule],
  controllers: [AgentsController, AgentBudgetController, ReviewsController],
  providers: [
    AgentsService,
    ReviewsService,
    GrowthService,
    AgentsEnabledGuard,
    AgentRunner,
    AuditService,
    AgentCheckpointerService,
    AgentContextFactory,
    ProposalExecutor,
    MentionSuggestService,
  ],
})
export class AgentsModule {}
