import { z } from 'zod';
import { DateTimeStringSchema } from './common.js';

/**
 * 资产中枢（Asset Hub）契约：个人 AI 记忆 / 规则 / 技能的捕获、策展与同步。
 *
 * - 三类资产共用一张表（Asset.type 区分）：memory 由 harness 捕获、rule / skill 由策展沉淀；
 * - 生命周期：pending（待确认）→ active（生效）→ archived（归档）/ stale（过期）；
 * - 项目锚点（ProjectAnchor）按 fingerprint 关联项目级资产，支持合并去重；
 * - PAT（msc_ 前缀）供 CLI / 外部 harness 调用 memory.* 工具，明文仅创建时返回一次；
 * - 数据以 userId 隔离，可见性收窄在服务端完成，本契约只描述结构。
 */

// ============ 枚举 ============

export const ASSET_TYPES = ['memory', 'rule', 'skill'] as const;
export const AssetTypeSchema = z.enum(ASSET_TYPES);
export type AssetType = z.infer<typeof AssetTypeSchema>;

export const ASSET_STATUSES = ['pending', 'active', 'archived', 'stale'] as const;
export const AssetStatusSchema = z.enum(ASSET_STATUSES);
export type AssetStatus = z.infer<typeof AssetStatusSchema>;

export const MEMORY_CATEGORIES = ['preference', 'fact', 'lesson'] as const;
export const MemoryCategorySchema = z.enum(MEMORY_CATEGORIES);
export type MemoryCategory = z.infer<typeof MemoryCategorySchema>;

export const ASSET_SCOPES = ['user', 'project'] as const;
export const AssetScopeSchema = z.enum(ASSET_SCOPES);
export type AssetScope = z.infer<typeof AssetScopeSchema>;

export const ASSET_GENERATION_METHODS = ['ai', 'human', 'imported', 'derived'] as const;
export const AssetGenerationMethodSchema = z.enum(ASSET_GENERATION_METHODS);
export type AssetGenerationMethod = z.infer<typeof AssetGenerationMethodSchema>;

// ============ 常量 ============

export const PAT_PREFIX = 'msc_';
export const MAX_ASSET_CONTENT_LENGTH = 50_000;
export const MAX_MEMORY_TITLE_LENGTH = 200;
export const MAX_MEMORY_RAW_INPUT_LENGTH = 10_000;
export const MAX_ASSET_TAGS_LENGTH = 500;
/** 单个技能的附属文件数量上限 */
export const MAX_ASSET_FILES = 50;
export const MAX_PAT_NAME_LENGTH = 100;
export const DEFAULT_MEMORY_SEARCH_LIMIT = 10;
export const MAX_MEMORY_SEARCH_LIMIT = 30;
export const MAX_MEMORY_GET_IDS = 20;

// PAT 限流
export const PAT_THROTTLE_LIMIT = 120;
export const PAT_THROTTLE_TTL_MS = 60_000;

// 渲染预算
export const RENDER_BUDGET_BYTES = 8_192;

// 版本快照保留上限（超出后裁剪最旧快照）
export const MAX_REVISION_HISTORY = 100;

// ============ PAT DTO ============

export const CreatePatInputSchema = z.object({
  name: z.string().trim().min(1).max(MAX_PAT_NAME_LENGTH),
  /** 有效期天数；不传则永不过期 */
  expiresInDays: z.number().int().min(1).max(3650).optional(),
});
export type CreatePatInput = z.infer<typeof CreatePatInputSchema>;

export const PatDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  tokenHint: z.string(),
  expiresAt: DateTimeStringSchema.nullable(),
  revokedAt: DateTimeStringSchema.nullable(),
  lastUsedAt: DateTimeStringSchema.nullable(),
  createdAt: DateTimeStringSchema,
});
export type PatDto = z.infer<typeof PatDtoSchema>;

/** 创建 PAT 响应：明文仅此一次 */
export const CreatePatResponseSchema = z.object({
  token: z.string(),
  pat: PatDtoSchema,
});
export type CreatePatResponse = z.infer<typeof CreatePatResponseSchema>;

// ============ 项目锚点 DTO ============

export const ProjectAnchorDtoSchema = z.object({
  id: z.string(),
  fingerprint: z.string(),
  displayName: z.string(),
  remoteUrl: z.string().nullable(),
  createdAt: DateTimeStringSchema,
  updatedAt: DateTimeStringSchema,
});
export type ProjectAnchorDto = z.infer<typeof ProjectAnchorDtoSchema>;

export const CreateProjectAnchorInputSchema = z.object({
  fingerprint: z.string().min(1),
  displayName: z.string().trim().min(1).max(200),
  remoteUrl: z.string().optional(),
});
export type CreateProjectAnchorInput = z.infer<typeof CreateProjectAnchorInputSchema>;

export const UpdateProjectAnchorInputSchema = z.object({
  displayName: z.string().trim().min(1).max(200).optional(),
});
export type UpdateProjectAnchorInput = z.infer<typeof UpdateProjectAnchorInputSchema>;

export const MergeAnchorsInputSchema = z.object({
  /** 保留的目标锚点 ID */
  targetId: z.string(),
  /** 被合并的源锚点 ID 列表 */
  sourceIds: z.array(z.string()).min(1),
});
export type MergeAnchorsInput = z.infer<typeof MergeAnchorsInputSchema>;

// ============ 资产 DTO ============

/** 技能附属文件（完整 SKILL.md 目录树中的单个文件） */
export const AssetFileDtoSchema = z.object({
  path: z.string(),
  content: z.string(),
  isExecutable: z.boolean(),
});
export type AssetFileDto = z.infer<typeof AssetFileDtoSchema>;

/** 写入附属文件的单文件入参（创建技能与整体替换文件共用） */
export const AssetFileInputSchema = z.object({
  path: z.string().min(1).max(500),
  content: z.string().max(MAX_ASSET_CONTENT_LENGTH),
  isExecutable: z.boolean().default(false),
});
export type AssetFileInput = z.infer<typeof AssetFileInputSchema>;

export const AssetDtoSchema = z.object({
  id: z.string(),
  type: AssetTypeSchema,
  status: AssetStatusSchema,
  scope: AssetScopeSchema,
  category: MemoryCategorySchema.nullable(),
  title: z.string(),
  tags: z.string(),
  content: z.string(),
  rawInput: z.string().nullable(),
  sourceHarness: z.string().nullable(),
  projectAnchorId: z.string().nullable(),
  projectAnchorName: z.string().nullable().optional(),
  promotedToId: z.string().nullable(),
  /** 当前版本号（每次内容变更 +1） */
  currentVersion: z.number().int().default(1),
  /** 外部引用 URL（GitHub 仓库、marketplace 链接等） */
  sourceUrl: z.string().nullable(),
  /** 生成方式 */
  generationMethod: AssetGenerationMethodSchema.nullable(),
  /** 派生/fork 来源资产 ID */
  derivedFromId: z.string().nullable(),
  /** 原作者显示名 */
  authorName: z.string().nullable(),
  /** 原作者主页 URL */
  authorUrl: z.string().nullable(),
  /** 技能附属文件；仅 type=skill 的 sync 响应可能携带 */
  files: z.array(AssetFileDtoSchema).optional(),
  createdAt: DateTimeStringSchema,
  updatedAt: DateTimeStringSchema,
});
export type AssetDto = z.infer<typeof AssetDtoSchema>;

/** 版本历史列表条目（不含正文，轻量） */
export const AssetRevisionDtoSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  title: z.string(),
  changeNote: z.string().nullable(),
  changedBy: z.string(),
  createdAt: DateTimeStringSchema,
});
export type AssetRevisionDto = z.infer<typeof AssetRevisionDtoSchema>;

/** 版本详情（含完整内容与文件快照） */
export const AssetRevisionDetailDtoSchema = AssetRevisionDtoSchema.extend({
  content: z.string(),
  tags: z.string(),
  category: MemoryCategorySchema.nullable(),
  scope: AssetScopeSchema,
  filesSnapshot: z.array(AssetFileDtoSchema),
});
export type AssetRevisionDetailDto = z.infer<typeof AssetRevisionDetailDtoSchema>;

export const CreateAssetInputSchema = z.object({
  type: AssetTypeSchema,
  title: z.string().trim().max(MAX_MEMORY_TITLE_LENGTH).optional(),
  content: z.string().min(1).max(MAX_ASSET_CONTENT_LENGTH),
  category: MemoryCategorySchema.optional(),
  scope: AssetScopeSchema.optional(),
  tags: z.string().max(MAX_ASSET_TAGS_LENGTH).optional(),
  projectAnchorId: z.string().optional(),
  sourceHarness: z.string().max(50).optional(),
  rawInput: z.string().max(MAX_MEMORY_RAW_INPUT_LENGTH).optional(),
  sourceUrl: z.string().url().max(2000).optional(),
  generationMethod: AssetGenerationMethodSchema.optional(),
  derivedFromId: z.string().optional(),
  authorName: z.string().max(200).optional(),
  authorUrl: z.string().url().max(2000).optional(),
  /** 技能附属文件：仅 type=skill 可传，与主内容一并原子创建 */
  files: z.array(AssetFileInputSchema).max(MAX_ASSET_FILES).optional(),
});
export type CreateAssetInput = z.infer<typeof CreateAssetInputSchema>;

export const UpdateAssetInputSchema = z.object({
  title: z.string().trim().max(MAX_MEMORY_TITLE_LENGTH).optional(),
  content: z.string().min(1).max(MAX_ASSET_CONTENT_LENGTH).optional(),
  category: MemoryCategorySchema.optional(),
  scope: AssetScopeSchema.optional(),
  tags: z.string().max(MAX_ASSET_TAGS_LENGTH).optional(),
  status: AssetStatusSchema.optional(),
  projectAnchorId: z.string().nullable().optional(),
  changeNote: z.string().max(500).optional(),
  sourceUrl: z.string().url().max(2000).optional(),
  generationMethod: AssetGenerationMethodSchema.optional(),
  derivedFromId: z.string().optional(),
  authorName: z.string().max(200).optional(),
  authorUrl: z.string().url().max(2000).optional(),
});
export type UpdateAssetInput = z.infer<typeof UpdateAssetInputSchema>;

// ============ 版本快照与来源追踪入参 ============

/** 整体替换技能附属文件 */
export const ReplaceFilesInputSchema = z.object({
  files: z.array(AssetFileInputSchema).max(MAX_ASSET_FILES),
});
export type ReplaceFilesInput = z.infer<typeof ReplaceFilesInputSchema>;

/** 独立更新来源追踪字段（PATCH 语义，null 表示清空） */
export const UpdateSourceInputSchema = z.object({
  sourceUrl: z.string().url().max(2000).nullable().optional(),
  generationMethod: AssetGenerationMethodSchema.nullable().optional(),
  derivedFromId: z.string().nullable().optional(),
  authorName: z.string().max(200).nullable().optional(),
  authorUrl: z.string().url().max(2000).nullable().optional(),
});
export type UpdateSourceInput = z.infer<typeof UpdateSourceInputSchema>;

/** 版本历史分页查询 */
export const ListRevisionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListRevisionsQuery = z.infer<typeof ListRevisionsQuerySchema>;

/** 回滚到指定版本（POST body 可以为空，或带 changeNote） */
export const RollbackInputSchema = z.object({
  changeNote: z.string().max(500).optional(),
});
export type RollbackInput = z.infer<typeof RollbackInputSchema>;

// ============ MCP 工具入参 ============

export const MemorySaveInputSchema = z.object({
  content: z.string().min(1).max(MAX_MEMORY_RAW_INPUT_LENGTH),
  category: MemoryCategorySchema.optional(),
  scope: AssetScopeSchema.optional(),
  projectFingerprint: z.string().optional(),
  harness: z.string().max(50).optional(),
});
export type MemorySaveInput = z.infer<typeof MemorySaveInputSchema>;

export const MemorySearchInputSchema = z.object({
  q: z.string().trim().min(1).max(200),
  category: MemoryCategorySchema.optional(),
  scope: AssetScopeSchema.optional(),
  limit: z.number().int().min(1).max(MAX_MEMORY_SEARCH_LIMIT).optional(),
});
export type MemorySearchInput = z.infer<typeof MemorySearchInputSchema>;

/** memory.search 返回的精简目录条目 */
export const MemorySearchItemDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: MemoryCategorySchema,
  scope: AssetScopeSchema,
});
export type MemorySearchItemDto = z.infer<typeof MemorySearchItemDtoSchema>;

export const MemorySearchDtoSchema = z.object({
  query: z.string(),
  mode: z.enum(['semantic', 'keyword']),
  degradedReason: z.string().nullable(),
  items: z.array(MemorySearchItemDtoSchema),
});
export type MemorySearchDto = z.infer<typeof MemorySearchDtoSchema>;

export const MemoryGetInputSchema = z.object({
  ids: z.array(z.string()).min(1).max(MAX_MEMORY_GET_IDS),
});
export type MemoryGetInput = z.infer<typeof MemoryGetInputSchema>;

// ============ 策展操作 ============

export const BatchConfirmInputSchema = z.object({
  ids: z.array(z.string()).min(1).max(100),
});
export type BatchConfirmInput = z.infer<typeof BatchConfirmInputSchema>;

export const AssetListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  category: MemoryCategorySchema.optional(),
  scope: AssetScopeSchema.optional(),
  projectAnchorId: z.string().optional(),
  status: AssetStatusSchema.optional(),
});
export type AssetListQuery = z.infer<typeof AssetListQuerySchema>;

// ============ 统计 ============

export const AssetStatsDtoSchema = z.object({
  totalCaptured: z.number().int(),
  totalConfirmed: z.number().int(),
  totalDiscarded: z.number().int(),
  confirmRate: z.number(),
  activeMemories: z.number().int(),
  activeRules: z.number().int(),
  activeSkills: z.number().int(),
  pendingCount: z.number().int(),
});
export type AssetStatsDto = z.infer<typeof AssetStatsDtoSchema>;

// ============ Sync 响应 ============

export const SyncPayloadDtoSchema = z.object({
  memories: z.array(AssetDtoSchema),
  rules: z.array(AssetDtoSchema),
  skills: z.array(AssetDtoSchema),
  anchors: z.array(ProjectAnchorDtoSchema),
});
export type SyncPayloadDto = z.infer<typeof SyncPayloadDtoSchema>;
