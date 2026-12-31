/**
 * 浏览器端 fetch 封装。
 *
 * 约定：
 * - 只请求同源 `/api/*`（next.config.ts rewrite 到 API_INTERNAL_URL），避免 CORS 与跨站 Cookie；
 * - 变更请求自动带 `X-CSRF-Token`（双提交 Cookie `maple_csrf`，非 HttpOnly）；
 * - 非 2xx 抛 ApiClientError（带 status / code / details）；
 * - 401 可选择性跳转登录页（默认不跳，交给调用方决定）。
 *
 * 这里只放通用能力，不放业务方法。
 */
import type { ErrorCode } from "@maple/shared";

export const CSRF_COOKIE = "maple_csrf";
export const CSRF_HEADER = "X-CSRF-Token";

export type ApiClientErrorCode = ErrorCode | "UNKNOWN" | "NETWORK_ERROR";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiClientErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ApiClientErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export type ClientApiOptions = {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** 仅用于离开页面时提交的小请求。 */
  keepalive?: boolean;
  /** 401 时跳转 /login（默认 false） */
  redirectOnUnauthorized?: boolean;
  /** fetch 的 credentials，默认 same-origin */
  credentials?: RequestCredentials;
};

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

function buildUrl(path: string): string {
  if (path.startsWith("/api/")) return path;
  return `/api${path.startsWith("/") ? path : `/${path}`}`;
}

function readCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${CSRF_COOKIE}=([^;]*)`),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

async function toApiClientError(response: Response): Promise<ApiClientError> {
  let message = `请求失败（${response.status}）`;
  let code: ApiClientErrorCode = "UNKNOWN";
  let details: unknown;

  try {
    const data = (await response.json()) as {
      code?: string;
      message?: string;
      details?: unknown;
    };
    if (typeof data.message === "string") message = data.message;
    if (typeof data.code === "string") code = data.code as ApiClientErrorCode;
    details = data.details;
  } catch {
    // 忽略非 JSON 错误体
  }

  return new ApiClientError(response.status, code, message, details);
}

function handleUnauthorized(options: ClientApiOptions): void {
  if (!options.redirectOnUnauthorized) return;
  if (typeof window === "undefined") return;
  const next = `${window.location.pathname}${window.location.search}`;
  window.location.href = `/login?next=${encodeURIComponent(next)}`;
}

async function request<T, TBody = unknown>(
  method: Method,
  path: string,
  body?: TBody,
  options: ClientApiOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    accept: "application/json",
    ...options.headers,
  };

  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  let payload: BodyInit | undefined;

  if (body !== undefined) {
    if (isFormData) {
      payload = body as unknown as FormData;
    } else {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }

  // 变更请求必须带 CSRF 双提交 token。
  // Cookie 可能还不存在（新域名首次变更、历史提案直接审批等）：
  // 这里自动 ensure 一次，而不是让裸 api.post（如 approve/reject）静默吃 403。
  if (method !== "GET") {
    const token = readCsrfToken() ?? (await ensureCsrfToken());
    if (token) headers[CSRF_HEADER] = token;
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path), {
      method,
      headers,
      body: payload,
      credentials: options.credentials ?? "same-origin",
      signal: options.signal,
      keepalive: options.keepalive,
    });
  } catch (error) {
    throw new ApiClientError(
      503,
      "NETWORK_ERROR",
      "网络请求失败，请稍后重试",
      error instanceof Error ? error.message : error,
    );
  }

  if (!response.ok) {
    if (response.status === 401) handleUnauthorized(options);
    throw await toApiClientError(response);
  }

  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return (await response.text()) as unknown as T;
  }

  return (await response.json()) as T;
}

export const api = {
  get: <T>(path: string, options?: ClientApiOptions) =>
    request<T>("GET", path, undefined, options),
  post: <T, TBody = unknown>(path: string, body?: TBody, options?: ClientApiOptions) =>
    request<T, TBody>("POST", path, body, options),
  patch: <T, TBody = unknown>(path: string, body?: TBody, options?: ClientApiOptions) =>
    request<T, TBody>("PATCH", path, body, options),
  put: <T, TBody = unknown>(path: string, body?: TBody, options?: ClientApiOptions) =>
    request<T, TBody>("PUT", path, body, options),
  delete: <T = void>(path: string, options?: ClientApiOptions) =>
    request<T>("DELETE", path, undefined, options),
};

/**
 * 保证 CSRF 双提交 Cookie 存在并返回 token。
 *
 * RSC 渲染时服务端调用 API 拿到的 Set-Cookie 不会回写给浏览器，
 * 所以首次变更前必须主动 GET /auth/csrf（同源经 rewrite 转发，响应头可落到浏览器）。
 *
 * 并发去重：同一时刻多个变更请求同时 ensure 时，只发一次 GET——
 * 否则两个响应各自生成新 token 互相覆盖 Set-Cookie，请求头反而对不上 Cookie。
 */
let csrfEnsuring: Promise<string> | null = null;

export async function ensureCsrfToken(): Promise<string> {
  const existing = readCsrfToken();
  if (existing) return existing;

  csrfEnsuring ??= api
    .get<{ token?: string }>("/auth/csrf")
    .then((result) => result?.token ?? readCsrfToken() ?? "")
    .finally(() => {
      csrfEnsuring = null;
    });
  return csrfEnsuring;
}

/**
 * 同步读取 CSRF 头（不触发网络）。
 *
 * 卸载 / 客户端导航时不能 await，只能拿 Cookie 里现成的 token 拼 header；
 * 拿不到就返回空对象，请求会被服务端按 403 拒绝（比静默丢稿更安全）。
 */
export function csrfHeadersSync(): Record<string, string> {
  const token = readCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

/** 把站内 API 路径拼成同源可 fetch 的绝对路径（卸载 flush 的手写 fetch 用） */
export function apiPath(path: string): string {
  return buildUrl(path);
}

/** 把任意错误转成可直接 toast 的文案 */
export function toErrorMessage(error: unknown, fallback = "操作失败，请稍后重试"): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
