import type {
  AssetDto,
  AssetFileDto,
  PatDto,
  ProjectAnchorDto,
} from '@maple/shared';
import type { Prisma } from '../../generated/prisma/client.js';

// ============ AgentAsset ============

export const ASSET_SELECT = {
  id: true,
  type: true,
  status: true,
  scope: true,
  category: true,
  title: true,
  tags: true,
  content: true,
  mainObjectKey: true,
  rawInput: true,
  sourceHarness: true,
  projectAnchorId: true,
  promotedToId: true,
  // --- 来源追踪与版本 ---
  sourceUrl: true,
  generationMethod: true,
  derivedFromId: true,
  authorName: true,
  authorUrl: true,
  currentVersion: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type AssetRecord = Prisma.AgentAssetGetPayload<{ select: typeof ASSET_SELECT }>;

/** 技能附属文件字段选择（objectKey 仅服务端内部使用，不对外输出） */
export const ASSET_FILE_SELECT = {
  path: true,
  content: true,
  isExecutable: true,
  objectKey: true,
} as const;

/** 带附属文件的资产选择（sync 时对 skill 使用，还原完整目录树） */
export const ASSET_WITH_FILES_SELECT = {
  ...ASSET_SELECT,
  files: {
    select: ASSET_FILE_SELECT,
    orderBy: { path: 'asc' as const },
  },
} as const;

export type AssetWithFilesRecord = Prisma.AgentAssetGetPayload<{
  select: typeof ASSET_WITH_FILES_SELECT;
}>;

export function toAssetDto(record: AssetRecord, anchorName?: string | null): AssetDto {
  return {
    id: record.id,
    type: record.type,
    status: record.status,
    scope: record.scope,
    category: record.category,
    title: record.title,
    tags: record.tags,
    content: record.content,
    rawInput: record.rawInput,
    sourceHarness: record.sourceHarness,
    projectAnchorId: record.projectAnchorId,
    projectAnchorName: anchorName ?? null,
    promotedToId: record.promotedToId,
    // --- 来源追踪与版本 ---
    currentVersion: record.currentVersion,
    sourceUrl: record.sourceUrl,
    generationMethod: record.generationMethod,
    derivedFromId: record.derivedFromId,
    authorName: record.authorName,
    authorUrl: record.authorUrl,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** 把带附属文件的记录映射为 AssetDto（files 字段随附） */
export function toAssetWithFilesDto(
  record: AssetWithFilesRecord,
  anchorName?: string | null,
): AssetDto {
  const files: AssetFileDto[] = record.files.map((f) => ({
    path: f.path,
    content: f.content,
    isExecutable: f.isExecutable,
  }));
  const base = toAssetDto(record as unknown as AssetRecord, anchorName);
  return { ...base, files };
}

// ============ PersonalAccessToken ============

export const PAT_SELECT = {
  id: true,
  name: true,
  tokenHint: true,
  expiresAt: true,
  revokedAt: true,
  lastUsedAt: true,
  createdAt: true,
} as const;

export type PatRecord = Prisma.PersonalAccessTokenGetPayload<{ select: typeof PAT_SELECT }>;

export function toPatDto(record: PatRecord): PatDto {
  return {
    id: record.id,
    name: record.name,
    tokenHint: record.tokenHint,
    expiresAt: record.expiresAt?.toISOString() ?? null,
    revokedAt: record.revokedAt?.toISOString() ?? null,
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}

// ============ ProjectAnchor ============

export const ANCHOR_SELECT = {
  id: true,
  fingerprint: true,
  displayName: true,
  remoteUrl: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type AnchorRecord = Prisma.ProjectAnchorGetPayload<{ select: typeof ANCHOR_SELECT }>;

export function toAnchorDto(record: AnchorRecord): ProjectAnchorDto {
  return {
    id: record.id,
    fingerprint: record.fingerprint,
    displayName: record.displayName,
    remoteUrl: record.remoteUrl,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
