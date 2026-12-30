/**
 * 服务端 fetch 封装（仅在 RSC / route handler / server action 中调用）。
 *
 * 约定：
 * - 浏览器永远请求同源 `/api/*`（见 next.config.ts 的 rewrites）；
 * - 服务端直连 `API_INTERNAL_URL`，并转发来访 Cookie，保证登录态与分享会话生效；
 * - 统一错误体 `{ statusCode, code, message, details? }` 解析为 ApiError；
 * - 404 直接抛 ApiError(code = 'NOT_FOUND')，由页面决定 `notFound()`。
 */
import { cookies } from "next/headers";

import type { ErrorCode } from "@maple/shared";

const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? "http://localhost:3001";

export type ApiErrorCode = ErrorCode | "UNKNOWN" | "NETWORK_ERROR";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ApiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export type ServerApiOptions = {
  /** 默认 no-store：全站按登录态动态渲染 */
  cache?: RequestCache;
  revalidate?: number;
  headers?: Record<string, string>;
  /** 公开预览不转发登录凭据。 */
  anonymous?: boolean;
  signal?: AbortSignal;
  /** 302 等跳转是否自动跟随，默认跟随 */
  redirect?: RequestRedirect;
};

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

function buildUrl(path: string): string {
  const base = API_INTERNAL_URL.replace(/\/$/, "");
  if (path.startsWith("/api/")) return `${base}${path}`;
  return `${base}/api${path.startsWith("/") ? path : `/${path}`}`;
}

async function forwardCookies(): Promise<string | null> {
  const store = await cookies();
  const value = store.toString();
  return value.length > 0 ? value : null;
}

async function request<T>(
  method: Method,
  path: string,
  body?: unknown,
  options: ServerApiOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    accept: "application/json",
    ...options.headers,
  };

  const cookieHeader = options.anonymous ? null : await forwardCookies();
  if (cookieHeader) headers.cookie = cookieHeader;

  let payload: BodyInit | undefined;
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let response: Response;
  try {
    const init: RequestInit = {
      method,
      headers,
      body: payload,
      signal: options.signal,
      redirect: options.redirect,
    };
    if (options.revalidate !== undefined) {
      init.next = { revalidate: options.revalidate };
    } else {
      init.cache = options.cache ?? "no-store";
    }
    response = await fetch(buildUrl(path), init);
  } catch (error) {
    throw new ApiError(
      503,
      "NETWORK_ERROR",
      `无法连接 API（${API_INTERNAL_URL}）`,
      error instanceof Error ? error.message : error,
    );
  }

  if (!response.ok) {
    throw await toApiError(response);
  }

  if (response.status === 204 || response.headers.get("content-length") === "0") {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return (await response.text()) as unknown as T;
  }

  return (await response.json()) as T;
}

async function toApiError(response: Response): Promise<ApiError> {
  let message = `API 请求失败（${response.status}）`;
  let code: ApiErrorCode = "UNKNOWN";
  let details: unknown;

  try {
    const data = (await response.json()) as {
      code?: string;
      message?: string;
      details?: unknown;
    };
    if (typeof data.message === "string") message = data.message;
    if (typeof data.code === "string") code = data.code as ApiErrorCode;
    details = data.details;
  } catch {
    // 非 JSON 错误体（例如反代返回的 HTML）保持默认文案
  }

  return new ApiError(response.status, code, message, details);
}

export function apiGet<T>(path: string, options?: ServerApiOptions): Promise<T> {
  return request<T>("GET", path, undefined, options);
}

/** GET，但 404 视为「没有」而不是异常 */
export async function apiGetOrNull<T>(
  path: string,
  options?: ServerApiOptions,
): Promise<T | null> {
  try {
    return await apiGet<T>(path, options);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function apiPost<T>(
  path: string,
  body?: unknown,
  options?: ServerApiOptions,
): Promise<T> {
  return request<T>("POST", path, body, options);
}

export function apiPatch<T>(
  path: string,
  body?: unknown,
  options?: ServerApiOptions,
): Promise<T> {
  return request<T>("PATCH", path, body, options);
}

export function apiPut<T>(
  path: string,
  body?: unknown,
  options?: ServerApiOptions,
): Promise<T> {
  return request<T>("PUT", path, body, options);
}

export function apiDelete<T = void>(
  path: string,
  options?: ServerApiOptions,
): Promise<T> {
  return request<T>("DELETE", path, undefined, options);
}

export { API_INTERNAL_URL };
