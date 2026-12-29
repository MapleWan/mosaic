import type { AssetListQuery, AssetType } from "@maple/shared";

export type AssetSection = AssetType | "inbox";
export type AssetFilters = Pick<AssetListQuery, "category" | "scope" | "status">;

export const SECTION_PATH = {
  inbox: "/assets",
  memory: "/assets/memories",
  rule: "/assets/rules",
  skill: "/assets/skills",
} as const;

export function assetParams(filters: AssetFilters, page: number) {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.scope) params.set("scope", filters.scope);
  if (filters.status) params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  return params;
}

/** 技能详情沿用列表查询参数，返回时可回到原来的筛选和页码。 */
export function assetListHref(section: AssetSection, filters: AssetFilters, page = 1) {
  const params = assetParams(filters, page);
  return SECTION_PATH[section] + (params.size ? `?${params}` : "");
}
