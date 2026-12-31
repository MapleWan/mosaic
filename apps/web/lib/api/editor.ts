/**
 * 编辑器（写作页）浏览器端接口。
 *
 * 与阅读侧 `lib/api/public.ts` 的区别：
 * - 这里全部是「owner 操作」，服务端会再校验 SessionGuard + 空间归属；
 * - 变更请求复用 `lib/api/client` 的封装，但先 `ensureCsrfToken()`：
 *   首屏由 RSC 渲染，Set-Cookie 不会回写浏览器，必须主动 GET /auth/csrf；
 * - 自动保存与冲突处理依赖服务端返回的 `updatedAt`（乐观并发）。
 */
import type {
  CreatePostInput,
  ImageDto,
  Paginated,
  PostDetailDto,
  SeriesDto,
  TagListDto,
  UpdatePostInput,
  Visibility,
} from "@maple/shared";

import { ApiClientError, CSRF_HEADER, api, ensureCsrfToken } from "./client";

/** 与服务端 AutosaveInputSchema 保持一致 */
export type EditorAutosaveInput = {
  title?: string;
  summary?: string;
  contentMd?: string;
  updatedAt: string;
};

export type EditorAutosaveResult = { updatedAt: string };

async function csrfHeaders(): Promise<Record<string, string>> {
  const token = await ensureCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

/** 文章详情（编辑页首屏由 RSC 取，客户端仅用于冲突后重新载入） */
export function fetchPost(spaceSlug: string, postSlug: string): Promise<PostDetailDto> {
  return api.get<PostDetailDto>(
    `/spaces/${encodeURIComponent(spaceSlug)}/posts/${encodeURIComponent(postSlug)}`,
  );
}

/** 新建文章：默认 status=draft，visibility 由元信息面板决定 */
export async function createPost(
  spaceSlug: string,
  input: UpdatePostInput & Pick<CreatePostInput, "references"> & { title: string },
): Promise<PostDetailDto> {
  const headers = await csrfHeaders();
  return api.post<PostDetailDto>(
    `/spaces/${encodeURIComponent(spaceSlug)}/posts`,
    input,
    { headers },
  );
}

/** 更新文章（PATCH 全量字段，服务端逐项可选） */
export async function updatePost(
  postId: string,
  input: UpdatePostInput,
): Promise<PostDetailDto> {
  const headers = await csrfHeaders();
  return api.patch<PostDetailDto>(`/posts/${encodeURIComponent(postId)}`, input, { headers });
}

/** 自动保存：带 updatedAt 做乐观并发，冲突返回 409 + details.updatedAt */
export async function autosavePost(
  postId: string,
  input: EditorAutosaveInput,
): Promise<EditorAutosaveResult> {
  const headers = await csrfHeaders();
  return api.post<EditorAutosaveResult>(
    `/posts/${encodeURIComponent(postId)}/autosave`,
    input,
    { headers },
  );
}

/** 一键切换可见性（草稿调服务端会 409，前端应提前禁用） */
export async function setPostVisibility(
  postId: string,
  visibility: Visibility,
): Promise<PostDetailDto> {
  const headers = await csrfHeaders();
  return api.patch<PostDetailDto>(
    `/posts/${encodeURIComponent(postId)}/visibility`,
    { visibility },
    { headers },
  );
}

/**
 * 迁移文章到另一个自己的空间。
 *
 * 服务端会一并处理 slug 重分配、系列清空、标签按名重建与封面图换空间；
 * 返回的是迁移后的文章详情（slug 可能变了）。
 */
export async function movePostToSpace(
  postId: string,
  targetSpaceId: string,
): Promise<PostDetailDto> {
  const headers = await csrfHeaders();
  return api.patch<PostDetailDto>(
    `/posts/${encodeURIComponent(postId)}/space`,
    { targetSpaceId },
    { headers },
  );
}

/** 空间标签列表（切换保存空间后重新取输入建议） */
export function listSpaceTags(spaceSlug: string): Promise<TagListDto> {
  return api.get<TagListDto>(`/spaces/${encodeURIComponent(spaceSlug)}/tags`);
}

/** 空间系列列表（切换保存空间后重新取系列下拉） */
export function listSpaceSeries(spaceSlug: string): Promise<SeriesDto[]> {
  return api.get<SeriesDto[]>(`/spaces/${encodeURIComponent(spaceSlug)}/series`);
}

export async function deletePost(postId: string): Promise<void> {
  const headers = await csrfHeaders();
  await api.delete(`/posts/${encodeURIComponent(postId)}`, { headers });
}

/* --------------------------------- 图片 --------------------------------- */

export type EditorImageListParams = {
  spaceId?: string;
  page?: number;
  pageSize?: number;
};

export function listImages(params: EditorImageListParams = {}): Promise<Paginated<ImageDto>> {
  const search = new URLSearchParams();
  if (params.spaceId) search.set("spaceId", params.spaceId);
  if (params.page && params.page > 1) search.set("page", String(params.page));
  if (params.pageSize) search.set("pageSize", String(params.pageSize));

  const query = search.toString();
  return api.get<Paginated<ImageDto>>(`/images${query ? `?${query}` : ""}`);
}

/**
 * 批量上传图片（multipart 字段名 files，与 API 契约一致）。
 *
 * 走 `api.post` 而非 XHR：编辑器只需要「成功/失败」，进度由 upload widget 表达。
 * 服务端按上传顺序返回 ImageDto[]。
 */
export async function uploadImages(
  files: File[],
  spaceId?: string,
): Promise<ImageDto[]> {
  const headers = await csrfHeaders();
  const form = new FormData();
  for (const file of files) form.append("files", file);
  if (spaceId) form.append("spaceId", spaceId);

  const result = await api.post<ImageDto[]>("/images", form, { headers });
  return Array.isArray(result) ? result : [];
}

/** 封面 / 正文图片统一走同源代理路径 */
export function imageSrc(id: string): string {
  return `/api/images/${id}`;
}

/* --------------------------------- 错误 --------------------------------- */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/**
 * 从 API 的 Zod flattenError 细节里提取「字段 → 第一条错误」。
 * details = { formErrors: string[], fieldErrors: Record<string, string[]> }
 */
export function extractFieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiClientError)) return {};
  const details = asRecord(error.details);
  if (!details) return {};

  const fieldErrors = asRecord(details.fieldErrors);
  const result: Record<string, string> = {};
  if (fieldErrors) {
    for (const [field, messages] of Object.entries(fieldErrors)) {
      if (Array.isArray(messages) && typeof messages[0] === "string") {
        result[field] = messages[0];
      }
    }
  }

  const formErrors = details.formErrors;
  if (Array.isArray(formErrors) && typeof formErrors[0] === "string") {
    result._form = formErrors[0];
  }

  return result;
}

/** 409 冲突时服务端会把最新 updatedAt 放进 details */
export function readConflictUpdatedAt(error: unknown): string | null {
  if (!(error instanceof ApiClientError)) return null;
  const details = asRecord(error.details);
  const value = details?.updatedAt;
  return typeof value === "string" ? value : null;
}
