/**
 * 站点设置的浏览器端接口。
 *
 * 站点资料与关于页 Markdown 分离：
 * - PATCH /settings：siteTitle / siteDescription / socialLinks / avatarImageId（avatarImageId 可为 null）
 * - PATCH /about：aboutMd
 * - PATCH /auth/password：改密（成功后 API 撤销其它会话）
 */
import type {
  ChangePasswordInput,
  SiteSettingsDto,
  SocialLinkDto,
  UpdateSiteSettingsInput,
} from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

/** PATCH /about 的响应形状（与 apps/api settings.service 的 AboutDto 一致） */
export type AboutProfileDto = {
  aboutMd: string;
  avatarImageId: string | null;
  socialLinks: SocialLinkDto[];
};

async function mutationHeaders(): Promise<Record<string, string>> {
  const token = await ensureCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

export async function updateSiteProfile(
  input: UpdateSiteSettingsInput,
): Promise<SiteSettingsDto> {
  return api.patch<SiteSettingsDto>("/settings", input, { headers: await mutationHeaders() });
}

export async function updateAboutMd(aboutMd: string): Promise<AboutProfileDto> {
  return api.patch<AboutProfileDto>("/about", { aboutMd }, { headers: await mutationHeaders() });
}

export async function changePassword(input: ChangePasswordInput): Promise<{ ok: true }> {
  return api.patch<{ ok: true }>("/auth/password", input, {
    headers: await mutationHeaders(),
  });
}
