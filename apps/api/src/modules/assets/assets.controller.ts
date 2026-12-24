import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  AssetListQuerySchema,
  AssetScopeSchema,
  BatchConfirmInputSchema,
  CreateAssetInputSchema,
  CreateProjectAnchorInputSchema,
  ListRevisionsQuerySchema,
  MAX_MEMORY_SEARCH_LIMIT,
  MemoryCategorySchema,
  MemorySaveInputSchema,
  MergeAnchorsInputSchema,
  ReplaceFilesInputSchema,
  RollbackInputSchema,
  UpdateAssetInputSchema,
  UpdateProjectAnchorInputSchema,
  UpdateSourceInputSchema,
  type AssetDto,
  type AssetListQuery,
  type AssetRevisionDetailDto,
  type AssetRevisionDto,
  type AssetStatsDto,
  type BatchConfirmInput,
  type CreateAssetInput,
  type CreateProjectAnchorInput,
  type ListRevisionsQuery,
  type MemorySaveInput,
  type MergeAnchorsInput,
  type Paginated,
  type ProjectAnchorDto,
  type ReplaceFilesInput,
  type RollbackInput,
  type SyncPayloadDto,
  type UpdateAssetInput,
  type UpdateProjectAnchorInput,
  type UpdateSourceInput,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { PatGuard } from '../../common/auth/pat.guard.js';
import { AnyAuthGuard } from '../../common/auth/any-auth.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PAT_THROTTLE } from '../../common/auth/pat.constants.js';
import type { ViewerRequest } from '../../common/http/request-context.js';
import { AssetsService, type MemoryCaptureResult, type MemorySearchResult } from './assets.service.js';
import { RevisionService } from './revision.service.js';
import { AnchorService } from './anchor.service.js';

/**
 * GET /assets/memories/search 的 HTTP 查询入参：query string 需要强转 / 枚举校验，
 * 字段语义与 shared 的 MemorySearchInputSchema 一致。
 */
const MemorySearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  category: MemoryCategorySchema.optional(),
  scope: AssetScopeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(MAX_MEMORY_SEARCH_LIMIT).optional(),
});
type MemorySearchQuery = z.infer<typeof MemorySearchQuerySchema>;

/**
 * 资产策展与同步端点。
 *
 * 路由前缀：/api/assets
 *
 * ⚠️ 路由顺序：NestJS 按声明顺序匹配，固定路径必须在通配 `:id` 之前。
 * 固定路径（SessionGuard / AnyAuthGuard / PatGuard）→ 锚点管理 → 通配 :id。
 */
@Controller('assets')
export class AssetsController {
  constructor(
    private readonly assets: AssetsService,
    private readonly revisions: RevisionService,
    private readonly anchors: AnchorService,
  ) {}

  // ===================== 固定路径（SessionGuard）=====================

  /** 收件箱：待确认资产 */
  @Get('inbox')
  @UseGuards(SessionGuard)
  inbox(
    @Query(new ZodValidationPipe(AssetListQuerySchema)) query: AssetListQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<AssetDto>> {
    return this.assets.inbox(viewer.user!.id, query);
  }

  /** 记忆列表 */
  @Get('memories')
  @UseGuards(SessionGuard)
  memories(
    @Query(new ZodValidationPipe(AssetListQuerySchema)) query: AssetListQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<AssetDto>> {
    return this.assets.listByType(viewer.user!.id, 'memory', query);
  }

  /** 规则列表 */
  @Get('rules')
  @UseGuards(SessionGuard)
  rules(
    @Query(new ZodValidationPipe(AssetListQuerySchema)) query: AssetListQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<AssetDto>> {
    return this.assets.listByType(viewer.user!.id, 'rule', query);
  }

  /** 技能列表 */
  @Get('skills')
  @UseGuards(SessionGuard)
  skills(
    @Query(new ZodValidationPipe(AssetListQuerySchema)) query: AssetListQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<AssetDto>> {
    return this.assets.listByType(viewer.user!.id, 'skill', query);
  }

  /** 统计 */
  @Get('stats')
  @UseGuards(SessionGuard)
  stats(@CurrentViewer() viewer: Viewer): Promise<AssetStatsDto> {
    return this.assets.stats(viewer.user!.id);
  }

  /** 批量确认 */
  @Post('batch-confirm')
  @UseGuards(SessionGuard)
  batchConfirm(
    @Body(new ZodValidationPipe(BatchConfirmInputSchema)) input: BatchConfirmInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<{ confirmed: number }> {
    return this.assets.batchConfirm(viewer.user!.id, input.ids).then((confirmed) => ({ confirmed }));
  }

  // ===================== 双通道固定路径（AnyAuthGuard：PAT 或 Session）=====================

  /**
   * 记忆捕获闭环：密钥检测 → LLM 提炼 → 语义去重 → pending 入库 → 触发索引。
   * 密钥命中返 400（code: ASSET_SECRET_DETECTED）；去重命中返 merged=true。
   */
  @Post('memories')
  @UseGuards(AnyAuthGuard)
  @Throttle(PAT_THROTTLE)
  createMemory(
    @Body(new ZodValidationPipe(MemorySaveInputSchema)) input: MemorySaveInput,
    @Req() req: ViewerRequest,
    @CurrentViewer() viewer: Viewer,
  ): Promise<MemoryCaptureResult> {
    return this.assets.createMemoryWithCapture(viewer.user!.id, input, req.patTokenId ?? null);
  }

  /** 记忆语义检索（向量化不可用时降级关键词），只查 active */
  @Get('memories/search')
  @UseGuards(AnyAuthGuard)
  @Throttle(PAT_THROTTLE)
  searchMemories(
    @Query(new ZodValidationPipe(MemorySearchQuerySchema)) query: MemorySearchQuery,
    @Req() req: ViewerRequest,
    @CurrentViewer() viewer: Viewer,
  ): Promise<MemorySearchResult> {
    return this.assets.searchMemories(viewer.user!.id, query, req.patTokenId ?? null);
  }

  /** 创建任意类型资产（创建即写「初始版本」快照） */
  @Post()
  @UseGuards(AnyAuthGuard)
  create(
    @Body(new ZodValidationPipe(CreateAssetInputSchema)) input: CreateAssetInput,
    @Req() req: ViewerRequest,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AssetDto> {
    return this.assets.create(viewer.user!.id, input, req.patTokenId ? 'cli' : 'web');
  }

  // ===================== 锚点管理（SessionGuard）=====================

  /** 锚点列表 */
  @Get('anchors')
  @UseGuards(SessionGuard)
  listAnchors(@CurrentViewer() viewer: Viewer): Promise<ProjectAnchorDto[]> {
    return this.anchors.list(viewer.user!.id);
  }

  /** 锚点合并（必须在 :id 路由之前） */
  @Post('anchors/merge')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  mergeAnchors(
    @Body(new ZodValidationPipe(MergeAnchorsInputSchema)) input: MergeAnchorsInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<void> {
    return this.anchors.merge(viewer.user!.id, input);
  }

  /** 锚点改名 */
  @Patch('anchors/:id')
  @UseGuards(SessionGuard)
  renameAnchor(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateProjectAnchorInputSchema)) input: UpdateProjectAnchorInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ProjectAnchorDto> {
    return this.anchors.rename(viewer.user!.id, id, input.displayName!);
  }

  // ===================== CLI/Sync 端点（PatGuard）=====================

  /** CLI 同步：返回 active 资产 */
  @Get('sync')
  @UseGuards(PatGuard)
  @Throttle(PAT_THROTTLE)
  async sync(
    @CurrentViewer() viewer: Viewer,
    @Query('project') projectFingerprint?: string,
  ): Promise<SyncPayloadDto> {
    // 如果传了 project fingerprint，先在当前用户名下解析为 anchorId（不跨用户）
    const anchorId = projectFingerprint
      ? await this.anchors.resolveByFingerprint(viewer.user!.id, projectFingerprint)
      : null;
    return this.assets.listActiveForSync(viewer.user!.id, anchorId);
  }

  /** CLI 创建锚点 */
  @Post('anchors')
  @UseGuards(PatGuard)
  @Throttle(PAT_THROTTLE)
  createAnchor(
    @Body(new ZodValidationPipe(CreateProjectAnchorInputSchema)) input: CreateProjectAnchorInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ProjectAnchorDto> {
    return this.anchors.findOrCreate(viewer.user!.id, input);
  }

  // ===================== 通配 :id 路由（AnyAuthGuard：PAT 或 Session）=====================

  /** 资产详情（含技能附属文件） */
  @Get(':id')
  @UseGuards(AnyAuthGuard)
  detail(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<AssetDto> {
    return this.assets.getDetail(viewer.user!.id, id);
  }

  /** 版本历史分页（version DESC，轻量字段） */
  @Get(':id/revisions')
  @UseGuards(AnyAuthGuard)
  listRevisions(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(ListRevisionsQuerySchema)) query: ListRevisionsQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<Paginated<AssetRevisionDto>> {
    return this.revisions.listRevisions(viewer.user!.id, id, query);
  }

  /** 版本详情（完整内容 + 文件快照） */
  @Get(':id/revisions/:version')
  @UseGuards(AnyAuthGuard)
  getRevision(
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AssetRevisionDetailDto> {
    return this.revisions.getRevision(viewer.user!.id, id, version);
  }

  /** 回滚到指定版本（回滚前自动快照，回滚本身始终可撤销） */
  @Post(':id/revisions/:version/rollback')
  @UseGuards(AnyAuthGuard)
  @HttpCode(200)
  rollback(
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
    @Body(new ZodValidationPipe(RollbackInputSchema.optional())) input: RollbackInput | undefined,
    @Req() req: ViewerRequest,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AssetDto> {
    return this.revisions.rollback(
      viewer.user!.id,
      id,
      version,
      req.patTokenId ? 'cli' : 'web',
      input?.changeNote,
    );
  }

  /** 批量替换附属文件（整体替换语义，替换后落快照） */
  @Put(':id/files')
  @UseGuards(AnyAuthGuard)
  replaceFiles(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ReplaceFilesInputSchema)) input: ReplaceFilesInput,
    @Req() req: ViewerRequest,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AssetDto> {
    return this.revisions.replaceFiles(viewer.user!.id, id, input, req.patTokenId ? 'cli' : 'web');
  }

  /** 更新来源元数据（只动来源列，不触发内容快照） */
  @Patch(':id/source')
  @UseGuards(AnyAuthGuard)
  updateSource(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateSourceInputSchema)) input: UpdateSourceInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AssetDto> {
    return this.assets.updateSource(viewer.user!.id, id, input);
  }

  // ===================== 通配 :id 路由（SessionGuard：收件箱确认等 Web 策展行为）=====================

  /** 确认资产 */
  @Post(':id/confirm')
  @UseGuards(SessionGuard)
  confirm(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<AssetDto> {
    return this.assets.confirm(viewer.user!.id, id);
  }

  /** 丢弃资产 */
  @Post(':id/discard')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  discard(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.assets.discard(viewer.user!.id, id);
  }

  /** 晋升记忆为规则 */
  @Post(':id/promote')
  @UseGuards(SessionGuard)
  promote(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<AssetDto> {
    return this.assets.promote(viewer.user!.id, id);
  }

  // ===================== 通配 :id 路由（AnyAuthGuard：CLI 更新 / 删除双通道）=====================

  /** 更新资产（双通道：CLI 经 PAT 调用） */
  @Patch(':id')
  @UseGuards(AnyAuthGuard)
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateAssetInputSchema)) input: UpdateAssetInput,
    @Req() req: ViewerRequest,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AssetDto> {
    return this.assets.update(viewer.user!.id, id, input, req.patTokenId ? 'cli' : 'web');
  }

  /** 删除资产（双通道：CLI 经 PAT 调用） */
  @Delete(':id')
  @UseGuards(AnyAuthGuard)
  @HttpCode(204)
  remove(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.assets.remove(viewer.user!.id, id);
  }
}
