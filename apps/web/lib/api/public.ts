/**
 * 公开端服务端数据层。
 *
 * 约定：
 * - 全部走 lib/api/server 的封装：服务端直连 API_INTERNAL_URL 并转发 Cookie，
 *   登录态、分享会话都由这一层透传；
 * - 只做「取数 + 形状归一」，不做可见性判断（过滤在 API 侧强制完成）；
 * - 页面拿到的失败统一是 ApiError，`attempt()` 包一层便于「404 → notFound()、
 *   其余 → 可读错误块」；
 * - 共享契约优先从 @maple/shared 导入，API 尚未导出到共享包的 DTO 在本地声明，
 *   字段与 apps/api 的响应保持一致。
 */
import type {
  DailyTemplateDto,
  DailyTodoTemplateDto,
  JournalDayDto,
  JournalTodayDto,
  WeeklyReviewDto,
  Paginated,
  PostDetailDto,
  PostListItemDto,
  ProfileDto,
  PublicProfileDto,
  PublicShareMetaDto,
  SearchResult,
  SeriesDetailDto,
  SeriesDto,
  SharedPostDto,
  SiteSettingsDto,
  SitemapEntry,
  SocialLinkDto,
  SpaceDto,
  StickyNoteDto,
  InviteInfoDto,
  TagListDto,
  Viewer,
} from "@maple/shared";

import { cache } from "react";

import { ApiError, apiGet } from "./server";

/** 匿名身份：API 不可达时的兜底，保证页面至少能渲染公开骨架 */
export const ANONYMOUS_VIEWER: Viewer = { authenticated: false, canEdit: false };

/**
 * API 的 `/about` 响应（apps/api settings.service 的 AboutDto）。
 * 共享包尚未导出该类型，这里按响应字段声明，避免两端各自猜测。
 */
export type AboutDto = {
  aboutMd: string;
  avatarImageId: string | null;
  socialLinks: SocialLinkDto[];
};

export type Result<T> = { ok: true; data: T } | { ok: false; error: ApiError };

/** 把可能抛错的取数收敛为 Result，页面据此决定 notFound() 还是错误块 */
export async function attempt<T>(promise: Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await promise };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, error };
    return {
      ok: false,
      error: new ApiError(500, "UNKNOWN", error instanceof Error ? error.message : "未知错误"),
    };
  }
}

/** 非关键数据（导航、站点名）用：失败即降级，不阻塞整页 */
async function fallback<T>(promise: Promise<T>, value: T): Promise<T> {
  try {
    return await promise;
  } catch {
    return value;
  }
}

/* ------------------------------ 身份 / 站点 ------------------------------ */

export function getViewer(): Promise<Viewer> {
  return apiGet<Viewer>("/auth/me");
}

/**
 * 当前身份（失败降级为匿名）。
 * 用 React cache 包一层：同一次 RSC 渲染里 layout 与页面共用同一次请求，不额外打 API。
 */
export const getViewerSafe = cache(async (): Promise<Viewer> => {
  return fallback(getViewer(), ANONYMOUS_VIEWER);
});

export function getSiteSettings(): Promise<SiteSettingsDto> {
  return apiGet<SiteSettingsDto>("/settings");
}

export function getSiteSettingsSafe(): Promise<SiteSettingsDto> {
  return fallback(getSiteSettings(), {
    siteTitle: "Mosaic",
    siteDescription: "",
    aboutMd: "",
    avatarImageId: null,
    socialLinks: [],
    // API 不可达时按「没开」兜底：宁可少一个入口，不要在开关未知时把智能体摆出来
    agentsEnabled: false,
  });
}

export function getAbout(): Promise<AboutDto> {
  return apiGet<AboutDto>("/about");
}

export function getSitemap(): Promise<SitemapEntry[]> {
  return apiGet<SitemapEntry[]>("/sitemap");
}

/* --------------------------------- 空间 --------------------------------- */

export function getSpaces(): Promise<SpaceDto[]> {
  return apiGet<SpaceDto[]>("/spaces");
}

/** 空间列表（失败降级为空）；同样用 cache 去重，避免 layout 与页面重复请求 */
export const getSpacesSafe = cache(async (): Promise<SpaceDto[]> => {
  return fallback(getSpaces(), []);
});

export function getSpace(slug: string): Promise<SpaceDto> {
  return apiGet<SpaceDto>(`/spaces/${encodeURIComponent(slug)}`);
}

/**
 * 自己的空间列表（含私密）：写作页「切换保存空间」的候选来源。
 *
 * 失败降级为空数组：只是少几个候选项，不该让整个写作页打不开。
 */
export const getMySpacesSafe = cache(async (): Promise<SpaceDto[]> => {
  return fallback(apiGet<SpaceDto[]>("/spaces?mine=true"), []);
});

/* --------------------------------- 文章 --------------------------------- */

export type PostListParams = {
  page?: number;
  pageSize?: number;
  tagSlug?: string;
  seriesSlug?: string;
  /** 仅空间 owner 有效；匿名请求里的 status 会被 API 忽略 */
  status?: "draft" | "published";
  visibility?: "private" | "public";
};

export function getPosts(
  spaceSlug: string,
  params: PostListParams = {},
  anonymous = false,
): Promise<Paginated<PostListItemDto>> {
  const search = new URLSearchParams();
  if (params.page && params.page > 1) search.set("page", String(params.page));
  if (params.pageSize) search.set("pageSize", String(params.pageSize));
  if (params.tagSlug) search.set("tagSlug", params.tagSlug);
  if (params.seriesSlug) search.set("seriesSlug", params.seriesSlug);
  if (params.status) search.set("status", params.status);
  if (params.visibility) search.set("visibility", params.visibility);

  const query = search.toString();
  return apiGet<Paginated<PostListItemDto>>(
    `/spaces/${encodeURIComponent(spaceSlug)}/posts${query ? `?${query}` : ""}`,
    { anonymous },
  );
}

export function getPost(spaceSlug: string, postSlug: string, anonymous = false): Promise<PostDetailDto> {
  return apiGet<PostDetailDto>(
    `/spaces/${encodeURIComponent(spaceSlug)}/posts/${encodeURIComponent(postSlug)}`,
    { anonymous },
  );
}

/* ------------------------------ 首页聚合 feed ------------------------------ */

export type FeedParams = {
  page?: number;
  pageSize?: number;
  /** 作者用户名过滤（公开个人主页复用同一入口） */
  author?: string;
};

/** 所有人的公开已发布文章，按发布时间倒序；匿名与登录口径一致 */
export function getFeed(params: FeedParams = {}): Promise<Paginated<PostListItemDto>> {
  const search = new URLSearchParams();
  if (params.page && params.page > 1) search.set("page", String(params.page));
  if (params.pageSize) search.set("pageSize", String(params.pageSize));
  if (params.author) search.set("author", params.author);

  const query = search.toString();
  return apiGet<Paginated<PostListItemDto>>(`/feed${query ? `?${query}` : ""}`);
}

/* ------------------------------- 用户资料 ------------------------------- */

/** 当前登录用户自己的资料（需登录） */
export function getProfile(): Promise<ProfileDto> {
  return apiGet<ProfileDto>("/profile");
}

/**
 * 自己的资料（需登录）：未登录、接口不可用时返回 null。
 * 首页据此按「首页默认页面」偏好重定向，失败时宁可留在社区 feed。
 */
export const getProfileSafe = cache(async (): Promise<ProfileDto | null> => {
  const viewer = await getViewerSafe();
  if (!viewer.authenticated) return null;
  try {
    return await getProfile();
  } catch {
    return null;
  }
});

/** 公开个人主页（匿名可访问；不存在 / 已禁用一律 404） */
export function getPublicProfile(username: string): Promise<PublicProfileDto> {
  return apiGet<PublicProfileDto>(`/users/${encodeURIComponent(username)}`);
}

/* ------------------------------- 标签 / 系列 ------------------------------ */

export function getTags(spaceSlug: string): Promise<TagListDto> {
  return apiGet<TagListDto>(`/spaces/${encodeURIComponent(spaceSlug)}/tags`);
}

export function getSeries(spaceSlug: string): Promise<SeriesDto[]> {
  return apiGet<SeriesDto[]>(`/spaces/${encodeURIComponent(spaceSlug)}/series`);
}

export function getSeriesDetail(spaceSlug: string, seriesSlug: string): Promise<SeriesDetailDto> {
  return apiGet<SeriesDetailDto>(
    `/spaces/${encodeURIComponent(spaceSlug)}/series/${encodeURIComponent(seriesSlug)}`,
  );
}

/* --------------------------------- 搜索 --------------------------------- */

export function search(query: string, spaceSlug?: string): Promise<SearchResult> {
  const params = new URLSearchParams({ q: query });
  if (spaceSlug) params.set("spaceSlug", spaceSlug);
  return apiGet<SearchResult>(`/search?${params.toString()}`);
}

/* --------------------------------- 分享 --------------------------------- */

export function getShareMeta(token: string): Promise<PublicShareMetaDto> {
  return apiGet<PublicShareMetaDto>(`/share/${encodeURIComponent(token)}`);
}

export function getSharedPost(token: string): Promise<SharedPostDto> {
  return apiGet<SharedPostDto>(`/share/${encodeURIComponent(token)}/post`);
}

/* --------------------------------- 邀请 --------------------------------- */

/** 注册页展示前预校验邀请链接是否有效（无效也返回 200 + valid:false） */
export function getInviteInfo(token: string): Promise<InviteInfoDto> {
  return apiGet<InviteInfoDto>(`/invite/info?token=${encodeURIComponent(token)}`);
}

/* ------------------------------- 每日记录 ------------------------------- */

export function getWeeklyReview(day?: string): Promise<WeeklyReviewDto> {
  return apiGet<WeeklyReviewDto>("/journal/reviews" + (day ? "?day=" + encodeURIComponent(day) : ""));
}

/** 工作台首屏：今天 + 统计（today 由服务端按 Asia/Shanghai 给出，前端不自算时区） */
export function getJournalToday(): Promise<JournalTodayDto> {
  return apiGet<JournalTodayDto>("/journal/today");
}

/** 某一天的记录（时间轴按天回看）；当天还没写过任何东西时 entry 为 null */
export function getJournalDay(day: string): Promise<JournalDayDto> {
  return apiGet<JournalDayDto>(`/journal/days/${encodeURIComponent(day)}`);
}

/** 自己的每日模板清单（默认模板排最前） */
export function getJournalTemplates(): Promise<DailyTemplateDto[]> {
  return apiGet<DailyTemplateDto[]>("/journal/templates");
}

/** 自己的每日待办模板清单（默认模板排最前） */
export function getJournalTodoTemplates(): Promise<DailyTodoTemplateDto[]> {
  return apiGet<DailyTodoTemplateDto[]>("/journal/todo-templates");
}

/* --------------------------------- 便笺 --------------------------------- */

/** 自己的全部便笺（置顶优先、最近更新在前）；量小不分页 */
export function getNotes(): Promise<StickyNoteDto[]> {
  return apiGet<StickyNoteDto[]>("/notes");
}
