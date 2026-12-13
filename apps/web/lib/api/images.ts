/**
 * 图片库浏览器端接口。
 *
 * - 列表 / 删除走 lib/api/client 的统一封装（自动带 CSRF）；
 * - 上传走 XMLHttpRequest：fetch 没有上传进度事件，而图片库要展示逐项与总体进度；
 * - 每次只上传一个文件，便于「逐项进度 + 逐项失败原因」，服务端本身支持单次多文件。
 */
import type { ImageDto, ImageSource, Paginated } from "@maple/shared";

import { ApiClientError, CSRF_HEADER, api, ensureCsrfToken } from "./client";

/** 与 apps/api images.service 的限制保持一致，仅用于前端预检与提示 */
export const IMAGE_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const IMAGE_MAX_FILES = 20;
export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/avif";

export type ImageListParams = {
  /** 省略表示全部空间（含未归类） */
  spaceId?: string;
  /** 省略按 library（写作素材）处理；agent = 智能体对话附图 */
  source?: ImageSource;
  page?: number;
  pageSize?: number;
};

export function imageRawUrl(id: string): string {
  return `/api/images/${id}`;
}

export function imageThumbUrl(id: string): string {
  return `/api/images/${id}?variant=thumb`;
}

/** 复制用的 Markdown 片段：图片统一走同源 API 代理，换域不用改数据 */
export function imageMarkdown(image: Pick<ImageDto, "id" | "originalName">): string {
  return `![${image.originalName}](/api/images/${image.id})`;
}

export function listImages(params: ImageListParams = {}): Promise<Paginated<ImageDto>> {
  const search = new URLSearchParams();
  if (params.spaceId) search.set("spaceId", params.spaceId);
  if (params.source) search.set("source", params.source);
  if (params.page && params.page > 1) search.set("page", String(params.page));
  if (params.pageSize) search.set("pageSize", String(params.pageSize));

  const query = search.toString();
  return api.get<Paginated<ImageDto>>(`/images${query ? `?${query}` : ""}`);
}

/**
 * 拉取全部图片（用于「未归类」筛选：API 的 spaceId 只支持具体空间，
 * 未归类需要前端按 spaceId === null 过滤）。
 * 逐页串行拉取并设置上限，避免异常数据导致无限循环。
 */
export async function fetchAllImages(pageSize = 50): Promise<ImageDto[]> {
  const first = await listImages({ page: 1, pageSize });
  const items = [...first.items];
  const maxPages = Math.min(first.totalPages, 40);

  for (let page = 2; page <= maxPages; page += 1) {
    const next = await listImages({ page, pageSize });
    items.push(...next.items);
  }

  return items;
}

function parseUploadError(xhr: XMLHttpRequest): ApiClientError {
  let message = `上传失败（${xhr.status || "网络错误"}）`;
  let code: ApiClientError["code"] = "UNKNOWN";
  let details: unknown;

  try {
    const data = JSON.parse(xhr.responseText) as {
      code?: string;
      message?: string;
      details?: unknown;
    };
    if (typeof data.message === "string") message = data.message;
    if (typeof data.code === "string") code = data.code as ApiClientError["code"];
    details = data.details;
  } catch {
    // 非 JSON 响应保持默认文案
  }

  return new ApiClientError(xhr.status || 0, code, message, details);
}

export type UploadOptions = {
  /** null / undefined 表示未归类 */
  spaceId?: string | null;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
};

/**
 * 上传单张图片，返回服务端落库后的 ImageDto。
 * 进度为 0-100 的整数，仅在浏览器报告 lengthComputable 时回调。
 */
export async function uploadImage(file: File, options: UploadOptions = {}): Promise<ImageDto> {
  const token = await ensureCsrfToken();

  const form = new FormData();
  form.append("files", file);
  if (options.spaceId) form.append("spaceId", options.spaceId);

  return new Promise<ImageDto>((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    const abortFromSignal = () => xhr.abort();
    if (options.signal) {
      if (options.signal.aborted) {
        reject(new ApiClientError(0, "NETWORK_ERROR", "上传已取消"));
        return;
      }
      options.signal.addEventListener("abort", abortFromSignal, { once: true });
    }

    const cleanup = () => {
      options.signal?.removeEventListener("abort", abortFromSignal);
    };

    xhr.open("POST", "/api/images");
    xhr.setRequestHeader("accept", "application/json");
    if (token) xhr.setRequestHeader(CSRF_HEADER, token);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !options.onProgress) return;
      const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
      options.onProgress(percent);
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText) as ImageDto[];
          const created = Array.isArray(data) ? data[0] : undefined;
          if (!created) {
            reject(new ApiClientError(xhr.status, "UNKNOWN", "服务端未返回图片信息"));
            return;
          }
          options.onProgress?.(100);
          resolve(created);
        } catch {
          reject(new ApiClientError(xhr.status, "UNKNOWN", "无法解析上传响应"));
        }
        return;
      }

      reject(parseUploadError(xhr));
    };

    xhr.onerror = () => {
      cleanup();
      reject(new ApiClientError(0, "NETWORK_ERROR", "网络中断，上传失败"));
    };

    xhr.onabort = () => {
      cleanup();
      reject(new ApiClientError(0, "NETWORK_ERROR", "上传已取消"));
    };

    xhr.send(form);
  });
}

export async function deleteImage(id: string): Promise<void> {
  const token = await ensureCsrfToken();
  await api.delete(`/images/${encodeURIComponent(id)}`, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}
