/**
 * 账号相关的浏览器端接口。
 *
 * 站点资料与 About 的写入口已随平台化改造移入管理后台（apps/admin），
 * 主站只保留改密；个人资料写入见 lib/api/profile.ts。
 */
import type { ChangePasswordInput } from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

export async function changePassword(input: ChangePasswordInput): Promise<{ ok: true }> {
  const token = await ensureCsrfToken();
  return api.patch<{ ok: true }>("/auth/password", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}
