/**
 * 管理后台 API 客户端（浏览器侧）。
 * - 一律走同源 `/api` 前缀：dev 由 vite proxy 转发到 localhost:3001，prod 由部署层反代；
 * - 会话 Cookie 为独立的 maple_admin_session（HttpOnly），fetch 用 same-origin 自动携带；
 * - 变更请求必须带 X-CSRF-Token，值与 maple_csrf Cookie 一致（双提交）：
 *   先 GET /admin/auth/csrf 让服务端下发 Cookie，再从 document.cookie 读回来。
 */
import type {
  AdminChangePasswordInput,
  AdminLoginInput,
  AdminPostDetailDto,
  AdminPostListItemDto,
  AdminSpaceItemDto,
  AdminStatsDto,
  AdminUserListItemDto,
  AdminViewerDto,
  InvitationDto,
  AdminSiteSettingsDto,
  SocialLinkDto,
  AdminUpdateSiteSettingsInput,
} from '@maple/shared';
import type { Paginated } from '@maple/shared';

/** GET/PATCH /admin/about 的响应（服务端 AboutDto） */
export interface AdminAboutDto {
  aboutMd: string;
  avatarImageId: string | null;
  socialLinks: SocialLinkDto[];
}

const BASE = '/api';
const CSRF_COOKIE = 'maple_csrf';
const CSRF_HEADER = 'X-CSRF-Token';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** 统一解包：非 2xx 时尽量读取 NestJS 的 { code, message } 错误体 */
async function unwrap<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* 空响应体 */
  }
  if (!res.ok) {
    const b = (body ?? {}) as { code?: string; message?: string };
    throw new ApiError(
      res.status,
      b.code ?? 'INTERNAL',
      typeof b.message === 'string' ? b.message : `请求失败（${res.status}）`,
    );
  }
  return body as T;
}

function readCookie(name: string): string | undefined {
  const pair = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : undefined;
}

let csrfEnsured: Promise<void> | null = null;

/** 确保 maple_csrf Cookie 存在（幂等，只发一次） */
function ensureCsrf(): Promise<void> {
  if (readCookie(CSRF_COOKIE)) return Promise.resolve();
  csrfEnsured ??= fetch(`${BASE}/admin/auth/csrf`, {
    method: 'GET',
    credentials: 'same-origin',
  })
    .then((res) => res.arrayBuffer() /* 丢弃响应体，只关心 Set-Cookie */)
    .then(() => undefined)
    .catch(() => {
      csrfEnsured = null;
    });
  return csrfEnsured;
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && method !== 'HEAD') {
    await ensureCsrf();
    const token = readCookie(CSRF_COOKIE);
    if (token) headers[CSRF_HEADER] = token;
  }
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  return unwrap<T>(res);
}

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}

// ---------------------------------------------------------------------------
// 认证
// ---------------------------------------------------------------------------

export const authApi = {
  me: () => request<AdminViewerDto>('GET', '/admin/auth/me'),
  login: (input: AdminLoginInput) =>
    request<AdminViewerDto>('POST', '/admin/auth/login', input),
  logout: () => request<void>('POST', '/admin/auth/logout'),
  changePassword: (input: AdminChangePasswordInput) =>
    request<void>('PATCH', '/admin/auth/password', input),
};

// ---------------------------------------------------------------------------
// 用户管理
// ---------------------------------------------------------------------------

export const usersApi = {
  list: (params: { page?: number; pageSize?: number; q?: string }) =>
    request<Paginated<AdminUserListItemDto>>('GET', `/admin/users${qs(params)}`),
  disable: (id: string) => request<AdminUserListItemDto>('PATCH', `/admin/users/${id}/disable`),
  enable: (id: string) => request<AdminUserListItemDto>('PATCH', `/admin/users/${id}/enable`),
  /** 重置密码：管理员直接指定新密码，服务端会清空该用户全部会话 */
  resetPassword: (id: string, newPassword: string) =>
    request<{ ok: true }>('PATCH', `/admin/users/${id}/password`, { newPassword }),
  remove: (id: string) => request<void>('DELETE', `/admin/users/${id}`),
};

// ---------------------------------------------------------------------------
// 邀请管理
// ---------------------------------------------------------------------------

export const invitationsApi = {
  /** 响应里的 token 是明文，仅此一次 */
  create: (expiresInDays: number) =>
    request<InvitationDto>('POST', '/admin/invitations', { expiresInDays }),
  list: () => request<InvitationDto[]>('GET', '/admin/invitations'),
  revoke: (id: string) => request<void>('DELETE', `/admin/invitations/${id}`),
};

// ---------------------------------------------------------------------------
// 站点设置 + About
// ---------------------------------------------------------------------------

export const settingsApi = {
  get: () => request<AdminSiteSettingsDto>('GET', '/admin/settings'),
  update: (input: AdminUpdateSiteSettingsInput) =>
    request<AdminSiteSettingsDto>('PATCH', '/admin/settings', input),
  getAbout: () => request<AdminAboutDto>('GET', '/admin/about'),
  updateAbout: (aboutMd: string) =>
    request<AdminAboutDto>('PATCH', '/admin/about', { aboutMd }),
};

// ---------------------------------------------------------------------------
// 内容管理
// ---------------------------------------------------------------------------

export const contentApi = {
  stats: () => request<AdminStatsDto>('GET', '/admin/stats'),
  posts: (params: {
    page?: number;
    pageSize?: number;
    username?: string;
    spaceSlug?: string;
    status?: string;
    visibility?: string;
    q?: string;
  }) => request<Paginated<AdminPostListItemDto>>('GET', `/admin/posts${qs(params)}`),
  post: (id: string) => request<AdminPostDetailDto>('GET', `/admin/posts/${id}`),
  setVisibility: (id: string, visibility: 'public' | 'private') =>
    request<AdminPostDetailDto>('PATCH', `/admin/posts/${id}/visibility`, { visibility }),
  removePost: (id: string) => request<void>('DELETE', `/admin/posts/${id}`),
  spaces: () => request<AdminSpaceItemDto[]>('GET', '/admin/spaces'),
  removeSpace: (id: string) => request<void>('DELETE', `/admin/spaces/${id}`),
};

/** 后台图片直链（admin 会话 Cookie 校验） */
export function adminImageUrl(id: string, variant: 'raw' | 'thumb' = 'thumb'): string {
  return `${BASE}/admin/images/${id}?variant=${variant}`;
}
