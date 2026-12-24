import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { LlmModule } from '../llm/llm.module.js';
import { ImagesModule } from '../images/images.module.js';
import { AssetsController } from './assets.controller.js';
import { PatController } from './pat.controller.js';
import { AssetsService } from './assets.service.js';
import { RevisionService } from './revision.service.js';
import { SkillStorageService } from './skill-storage.service.js';
import { PatService } from './pat.service.js';
import { AssetAuditService } from './asset-audit.service.js';
import { AnchorService } from './anchor.service.js';
import { RefinementService } from './refinement.service.js';
import { DedupService } from './dedup.service.js';

/**
 * P10：Agent 资产中枢模块。
 *
 * 包含：
 * - PAT 认证管理（创建 / 列表 / 吊销 / 验证）
 * - 记忆 / 规则 / 技能资产的 CRUD 与策展流转
 * - 记忆捕获闭环（密钥检测 → 提炼 → 去重 → pending 入库，供 CLI 捕获端点调用）
 * - 项目锚点管理（fingerprint 去重、合并）
 * - CLI sync 端点（PatGuard 保护）
 * - 版本快照（AssetRevision 的写入 / 浏览 / 回滚，内容变更自动留痕）
 * - 审计日志（fire-and-forget）
 *
 * 依赖方向：import KnowledgeModule（向量索引 + 语义检索）+ LlmModule（embedding 配置）+ ImagesModule（复用 S3Service 存技能文件）；
 * 不反向依赖 agents / posts / journal 等业务模块。
 */
@Module({
  imports: [KnowledgeModule, LlmModule, ImagesModule],
  // PatController 必须先于 AssetsController 注册：NestJS 按注册顺序匹配路由，
  // 否则 GET /api/assets/tokens 会被 AssetsController 的通配 @Get(':id') 抢先匹配（404）。
  controllers: [PatController, AssetsController],
  providers: [
    AssetsService,
    RevisionService,
    SkillStorageService,
    PatService,
    AssetAuditService,
    AnchorService,
    RefinementService,
    DedupService,
  ],
  exports: [AssetsService, RevisionService, PatService, AssetAuditService],
})
export class AssetsModule {}
