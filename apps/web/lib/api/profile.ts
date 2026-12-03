/**
 * 个人资料（站点用户自己）的浏览器端接口。
 *
 * - PATCH /profile：displayName / bio / aboutMd / avatarImageId / socialLinks（PATCH 语义）
 * - 站点设置与 About 已移入管理后台，主站不再提供站点级写入口。
 */
import type { ProfileDto, UpdateProfileInput } from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

export async function updateProfile(input: UpdateProfileInput): Promise<ProfileDto> {
  const token = await ensureCsrfToken();
  return api.patch<ProfileDto>("/profile", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}
