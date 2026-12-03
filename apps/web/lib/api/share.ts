/**
 * 私密文章分享链接的浏览器端接口（仅空间 owner）。
 *
 * - GET 返回当前有效链接或 null；
 * - POST 生成新链接并自动撤销旧链接（每篇最多一个有效分享）；
 * - DELETE 撤销，幂等。
 */
import type { CreateShareInput, ShareDto } from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

async function mutationHeaders(): Promise<Record<string, string>> {
  const token = await ensureCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

export function getPostShare(postId: string): Promise<ShareDto | null> {
  return api.get<ShareDto | null>(`/posts/${encodeURIComponent(postId)}/share`);
}

export async function createPostShare(
  postId: string,
  input: CreateShareInput,
): Promise<ShareDto> {
  return api.post<ShareDto>(`/posts/${encodeURIComponent(postId)}/share`, input, {
    headers: await mutationHeaders(),
  });
}

export async function revokePostShare(postId: string): Promise<void> {
  return api.delete(`/posts/${encodeURIComponent(postId)}/share`, {
    headers: await mutationHeaders(),
  });
}
