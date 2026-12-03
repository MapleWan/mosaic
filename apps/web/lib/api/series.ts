/**
 * 系列管理的浏览器端接口。
 *
 * 读侧仍走 lib/api/public（RSC 首屏取数），这里只补写侧：
 * - POST   /series              创建（body 带 spaceId，归属空间）
 * - PATCH  /series/:id          改名 / 改 slug / 改描述（字段全可选，未传不动）
 * - DELETE /series/:id          删除，服务端对系列内文章做 seriesId SetNull，文章本身不删
 * - PATCH  /posts/series/assign 批量加入 / 移出系列（一个请求原子写完）
 *
 * 弹层里的文章列表与变更后的 postCount 刷新，也需要浏览器侧的 GET：
 * RSC 首屏只取过一遍，客户端增量变更后拿不到（不依赖 router.refresh 整页重取）。
 *
 * 接口都由 SessionGuard 保护（仅空间 owner），slug 冲突返回 409 可读文案；
 * 变更请求统一先 ensureCsrfToken()，与 settings.ts / editor.ts 一致。
 */
import type {
  AssignSeriesInput,
  AssignSeriesResultDto,
  Paginated,
  PostListItemDto,
  SeriesDto,
  UpdateSeriesInput,
  CreateSeriesInput,
} from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

async function csrfHeaders(): Promise<Record<string, string>> {
  const token = await ensureCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

export async function createSeries(input: CreateSeriesInput): Promise<SeriesDto> {
  const headers = await csrfHeaders();
  return api.post<SeriesDto>("/series", input, { headers });
}

export async function updateSeries(id: string, input: UpdateSeriesInput): Promise<SeriesDto> {
  const headers = await csrfHeaders();
  return api.patch<SeriesDto>(`/series/${encodeURIComponent(id)}`, input, { headers });
}

/** 删除系列：204 无响应体，系列内文章只是不再属于该系列 */
export async function deleteSeries(id: string): Promise<void> {
  const headers = await csrfHeaders();
  await api.delete(`/series/${encodeURIComponent(id)}`, { headers });
}

/** 批量加入 / 移出系列：ids 上限 50，seriesId 为 null 时一并清空序号 */
export async function assignPostsToSeries(
  input: AssignSeriesInput,
): Promise<AssignSeriesResultDto> {
  const headers = await csrfHeaders();
  return api.patch<AssignSeriesResultDto>("/posts/series/assign", input, { headers });
}

export type SeriesPostListParams = {
  page?: number;
  pageSize?: number;
  /** 只看尚未归属任何系列的文章 */
  noSeries?: boolean;
};

/** 浏览器侧拉某空间文章列表（批量挑选弹层分页用，pageSize 服务端上限 50） */
export function listSpacePosts(
  spaceSlug: string,
  params: SeriesPostListParams = {},
): Promise<Paginated<PostListItemDto>> {
  const search = new URLSearchParams();
  if (params.page && params.page > 1) search.set("page", String(params.page));
  if (params.pageSize) search.set("pageSize", String(params.pageSize));
  if (params.noSeries) search.set("noSeries", "true");

  const query = search.toString();
  return api.get<Paginated<PostListItemDto>>(
    `/spaces/${encodeURIComponent(spaceSlug)}/posts${query ? `?${query}` : ""}`,
  );
}

/** 变更后重取该空间的系列清单，拿最新 postCount */
export function listSeries(spaceSlug: string): Promise<SeriesDto[]> {
  return api.get<SeriesDto[]>(`/spaces/${encodeURIComponent(spaceSlug)}/series`);
}
