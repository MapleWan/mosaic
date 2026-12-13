/**
 * 便笺的浏览器端接口（速记浮层与便笺墙都会用）。
 *
 * - GET    /notes        拉全部便笺（浮层打开时取「最近记下」）
 * - POST   /notes        新建一张（速记条 / 浮层 / 新建按钮共用）
 * - PATCH  /notes/:id    改正文 / 换纸色 / 置顶（编辑自动保存用）
 * - DELETE /notes/:id    删除（撤销 = 用同样内容重新 POST，id 会变，可接受）
 *
 * 全部接口由 SessionGuard 保护（仅本人数据），变更请求统一先 ensureCsrfToken()，
 * 与 journal.ts 一致。「转为待办」不在这层：直接复用 journal 的 POST /journal/todos。
 */
import type { CreateNoteInput, StickyNoteDto, UpdateNoteInput } from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

async function csrfHeaders(): Promise<Record<string, string>> {
  const token = await ensureCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

/** 浏览器端读侧（浮层用）；RSC 首屏走 lib/api/public 的 getNotes */
export async function listNotes(): Promise<StickyNoteDto[]> {
  return api.get<StickyNoteDto[]>("/notes");
}

export async function createNote(input: CreateNoteInput): Promise<StickyNoteDto> {
  const headers = await csrfHeaders();
  return api.post<StickyNoteDto>("/notes", input, { headers });
}

export async function updateNote(id: string, input: UpdateNoteInput): Promise<StickyNoteDto> {
  const headers = await csrfHeaders();
  return api.patch<StickyNoteDto>(`/notes/${encodeURIComponent(id)}`, input, { headers });
}

export async function deleteNote(id: string): Promise<void> {
  const headers = await csrfHeaders();
  await api.delete(`/notes/${encodeURIComponent(id)}`, { headers });
}
