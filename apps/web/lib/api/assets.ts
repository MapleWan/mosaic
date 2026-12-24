/**
 * 资产中枢（Asset Hub）浏览器端 API 封装。
 *
 * 约定与 lib/api/client 一致：只请求同源 `/api/assets/*`，变更请求由 client
 * 自动注入 CSRF 双提交 token；类型全部从 @maple/shared 契约导入。
 */
import type {
  AssetDto,
  AssetFileDto,
  AssetListQuery,
  AssetRevisionDetailDto,
  AssetRevisionDto,
  AssetStatsDto,
  BatchConfirmInput,
  CreateAssetInput,
  CreatePatInput,
  CreatePatResponse,
  MergeAnchorsInput,
  Paginated,
  PatDto,
  ProjectAnchorDto,
  ReplaceFilesInput,
  UpdateAssetInput,
  UpdateProjectAnchorInput,
  UpdateSourceInput,
} from "@maple/shared";

import { api } from "./client";

/** 把查询对象拼成 querystring，剔除 undefined / 空串，避免出现 `page=undefined` */
function toQueryString(query?: Partial<AssetListQuery>): string {
  if (!query) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

/* --------------------------------- 策展 --------------------------------- */

/** 收件箱：待确认资产（分页） */
export const getInbox = (query?: Partial<AssetListQuery>) =>
  api.get<Paginated<AssetDto>>(`/assets/inbox${toQueryString(query)}`);

/** 记忆列表 */
export const getMemories = (query?: Partial<AssetListQuery>) =>
  api.get<Paginated<AssetDto>>(`/assets/memories${toQueryString(query)}`);

/** 规则列表 */
export const getRules = (query?: Partial<AssetListQuery>) =>
  api.get<Paginated<AssetDto>>(`/assets/rules${toQueryString(query)}`);

/** 技能列表 */
export const getSkills = (query?: Partial<AssetListQuery>) =>
  api.get<Paginated<AssetDto>>(`/assets/skills${toQueryString(query)}`);

/** 确认单条资产（pending → active） */
export const confirmAsset = (id: string) =>
  api.post<AssetDto>(`/assets/${encodeURIComponent(id)}/confirm`);

/** 丢弃单条资产 */
export const discardAsset = (id: string) =>
  api.post<void>(`/assets/${encodeURIComponent(id)}/discard`);

/** 批量确认 */
export const batchConfirm = (ids: string[]) =>
  api.post<{ confirmed: number }>("/assets/batch-confirm", { ids } satisfies BatchConfirmInput);

/** 晋升记忆为规则 */
export const promoteAsset = (id: string) =>
  api.post<AssetDto>(`/assets/${encodeURIComponent(id)}/promote`);

/** 编辑资产 */
export const updateAsset = (id: string, input: UpdateAssetInput) =>
  api.patch<AssetDto>(`/assets/${encodeURIComponent(id)}`, input);

/** 删除资产 */
export const deleteAsset = (id: string) =>
  api.delete(`/assets/${encodeURIComponent(id)}`);

/** 手动新建资产 */
export const createAsset = (input: CreateAssetInput) => api.post<AssetDto>("/assets", input);

/** 统计摘要 */
export const getStats = () => api.get<AssetStatsDto>("/assets/stats");

/* ----------------------------- 详情 / 版本 / 文件 ----------------------------- */

/** 资产详情（skill 类型含 files 附属文件） */
export const getAsset = (id: string) =>
  api.get<AssetDto>(`/assets/${encodeURIComponent(id)}`);

/** 版本历史（分页，version 倒序） */
export const listRevisions = (id: string, query?: Partial<AssetListQuery>) =>
  api.get<Paginated<AssetRevisionDto>>(
    `/assets/${encodeURIComponent(id)}/revisions${toQueryString(query)}`,
  );

/** 版本详情（含正文与 filesSnapshot，用于 diff） */
export const getRevision = (id: string, version: number) =>
  api.get<AssetRevisionDetailDto>(
    `/assets/${encodeURIComponent(id)}/revisions/${version}`,
  );

/** 回滚到指定版本（生成一个新版本，历史不丢失） */
export const rollbackAsset = (id: string, version: number, changeNote?: string) =>
  api.post<AssetDto>(
    `/assets/${encodeURIComponent(id)}/revisions/${version}/rollback`,
    changeNote ? { changeNote } : undefined,
  );

/** 整体替换技能附属文件（服务端以本次提交为准，删除 = 不再出现） */
export const replaceFiles = (id: string, files: AssetFileDto[]) =>
  api.put<AssetDto>(`/assets/${encodeURIComponent(id)}/files`, {
    files,
  } satisfies ReplaceFilesInput);

/** 独立更新来源追踪字段（null 表示清空对应项） */
export const updateAssetSource = (id: string, input: UpdateSourceInput) =>
  api.patch<AssetDto>(`/assets/${encodeURIComponent(id)}/source`, input);

/* ---------------------------------- PAT --------------------------------- */

export const getTokens = () => api.get<PatDto[]>("/assets/tokens");

export const createToken = (input: CreatePatInput) =>
  api.post<CreatePatResponse>("/assets/tokens", input);

export const revokeToken = (id: string) =>
  api.delete(`/assets/tokens/${encodeURIComponent(id)}`);

/* --------------------------------- 锚点 --------------------------------- */

export const getAnchors = () => api.get<ProjectAnchorDto[]>("/assets/anchors");

export const renameAnchor = (id: string, input: UpdateProjectAnchorInput) =>
  api.patch<ProjectAnchorDto>(`/assets/anchors/${encodeURIComponent(id)}`, input);

export const mergeAnchors = (input: MergeAnchorsInput) =>
  api.post<void>("/assets/anchors/merge", input);
