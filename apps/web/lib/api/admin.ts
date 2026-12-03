/**
 * 登录用户 / 写作页面的服务端鉴权入口。
 *
 * 本文件存在的核心是区分两类失败：
 * - 「明确未登录」：/auth/me 返回 200 + authenticated:false，或显式 401
 *   → redirect 到 /login（带上站内回跳路径）；
 * - 「API 不可达 / 5xx」：基础设施故障，不是身份问题 → 返回错误给页面渲染
 *   可重试的错误块。否则容器刚起、API 还在迁移时访问 /settings 会被踢到登录页，
 *   用户登录成功后仍然回不到目标页，看起来像「登录失效」。
 *
 * 细粒度权限仍由 API 强制，这里只回答「有没有资格进这个页面」。
 */
import { redirect } from "next/navigation";

import type { Viewer } from "@maple/shared";

import { getViewer } from "./public";
import { ApiError } from "./server";

export type AdminAccess = { ok: true; viewer: Viewer } | { ok: false; error: ApiError };
export type EditAccess = { ok: true } | { ok: false; error: ApiError };

/** 只接受站内相对路径，避免开放重定向 */
function safeNext(next: string): string {
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  return next;
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(500, "UNKNOWN", error instanceof Error ? error.message : "未知错误");
}

/**
 * 读当前身份。
 * 401 折叠成匿名（交给 redirect）；网络错误 / 5xx 原样回传，绝不降级成匿名。
 */
async function readViewer(): Promise<Viewer | ApiError> {
  try {
    return await getViewer();
  } catch (error) {
    const apiError = toApiError(error);
    if (apiError.status === 401) {
      return { authenticated: false, canEdit: false };
    }
    return apiError;
  }
}

/**
 * 保证当前访问者是已登录用户。
 * 匿名 → /login?next=...；API 不可达 → { ok: false, error } 由页面渲染错误块。
 * 注意：只回答「有没有登录」；具体到某个空间 / 文章的操作权限，
 * 由 API 返回的 canManage 类字段和页面归属判断负责。
 */
export async function requireUser(next: string): Promise<AdminAccess> {
  const result = await readViewer();
  if (result instanceof ApiError) return { ok: false, error: result };

  if (!result.authenticated) {
    redirect(`/login?next=${encodeURIComponent(safeNext(next))}`);
  }

  return { ok: true, viewer: result };
}

/** 写作页（新建 / 编辑）只需要「已登录」这一件事，不需要 Viewer 本身 */
export async function requireEditAccess(next: string): Promise<EditAccess> {
  const access = await requireUser(next);
  return access.ok ? { ok: true } : access;
}
