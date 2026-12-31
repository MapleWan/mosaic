import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { HealthController } from './health.controller.js';
import {
  GLOBAL_THROTTLE_TTL_MS,
  resolveGlobalThrottleLimit,
} from './common/throttle/throttle-policy.js';
import { PrismaModule } from './common/prisma/prisma.module.js';
import { VisibilityModule } from './common/visibility/visibility.module.js';
import { CsrfGuard } from './common/auth/csrf.guard.js';
import { ViewerMiddleware } from './common/auth/viewer.middleware.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { SpacesModule } from './modules/spaces/spaces.module.js';
import { PostsModule } from './modules/posts/posts.module.js';
import { TagsModule } from './modules/tags/tags.module.js';
import { SeriesModule } from './modules/series/series.module.js';
import { SearchModule } from './modules/search/search.module.js';
import { ImagesModule } from './modules/images/images.module.js';
import { ShareModule } from './modules/share/share.module.js';
import { ImportModule } from './modules/import/import.module.js';
import { InvitationsModule } from './modules/invitations/invitations.module.js';
import { ProfileModule } from './modules/profile/profile.module.js';
import { JournalModule } from './modules/journal/journal.module.js';
import { NotesModule } from './modules/notes/notes.module.js';
import { LlmModule } from './modules/llm/llm.module.js';
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js';
import { PersonalKnowledgeModule } from './modules/personal-knowledge/personal-knowledge.module.js';
import { AgentsModule } from './modules/agents/agents.module.js';
import { AssetsModule } from './modules/assets/assets.module.js';
import { AdminModule } from './modules/admin/admin.module.js';

@Module({
  imports: [
    // 本地开发从仓库根 .env 读取；容器内以环境变量注入
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
    }),
    // 全局限流：默认每 IP 100 次 / 分钟，可用 THROTTLE_GLOBAL_LIMIT 覆盖（便于部署调优 / 自测）。
    // 只是兜底：登录按 username、分享解锁按 token 单独计数；图片读取与 /health 直接豁免。
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          name: 'default',
          ttl: GLOBAL_THROTTLE_TTL_MS,
          limit: resolveGlobalThrottleLimit(config.get<string>('THROTTLE_GLOBAL_LIMIT')),
        },
      ],
    }),
    PrismaModule,
    VisibilityModule,
    AuthModule,
    SettingsModule,
    // P3：内容读写（顺序无所谓，路由前缀互不冲突）
    SpacesModule,
    PostsModule,
    TagsModule,
    SeriesModule,
    // P4：搜索 / 图片 / 分享 / 导入
    SearchModule,
    ImagesModule,
    ShareModule,
    ImportModule,
    // P5：多用户——邀请注册 + 个人资料（feed 路由在 PostsModule 内）
    InvitationsModule,
    ProfileModule,
    // P7：每日记录工作台（按用户隔离的私密域，不挂空间）
    JournalModule,
    // P7.5：便笺（同样按用户隔离的速记域，不挂自然日）
    NotesModule,
    // P8：用户级 LLM 模型配置（按用户隔离的凭据域）
    LlmModule,
    // P8.5：知识库 RAG 分块索引（消费 Llm 的向量配置，被内容模块与智能体消费）
    KnowledgeModule,
    PersonalKnowledgeModule,
    // P9：多智能体工作台（受站点总开关控制，关掉即整条 /api/agents/* 返回 404）
    AgentsModule,
    // P10：Agent 资产中枢（PAT 认证 + 记忆/规则/技能存储 + CLI 捕获闭环）
    AssetsModule,
    // P6：独立管理后台 API（/admin/*）
    AdminModule,
  ],
  controllers: [HealthController],
  providers: [
    ViewerMiddleware,
    // 顺序：先限流，再 CSRF，避免被刷时先做无谓的 token 比较
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
