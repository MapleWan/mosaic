/**
 * 每日记录的浏览器端接口。
 *
 * 读侧走 lib/api/public（RSC 首屏取数），这里只补写侧：
 * - PUT    /journal/days/:day            保存当日正文（upsert，自动保存用）
 * - POST   /journal/days/:day/checkin    打卡 / 取消打卡，返回 entry + 重算统计
 * - POST   /journal/todos                新建待办（可带当天内的起止时刻）
 * - PATCH  /journal/todos/:id            改文本 / 勾选 / 排序 / 时间段
 * - DELETE /journal/todos/:id            删除待办
 * - POST   /journal/templates            新建模板
 * - PATCH  /journal/templates/:id        改名 / 改正文 / 设默认（默认唯一）
 * - DELETE /journal/templates/:id        删除模板（已套用的记录 templateId 自动置空）
 * - POST   /journal/templates/apply      把模板正文覆盖写入某一天
 * - POST   /journal/todo-templates       新建待办模板（条目可带时间段）
 * - PATCH  /journal/todo-templates/:id   改名 / 改条目 / 设默认（默认唯一）
 * - DELETE /journal/todo-templates/:id   删除待办模板（已套用出去的待办不受影响）
 * - POST   /journal/todo-templates/apply 把模板条目追加到某一天（完全相同的未完成项自动跳过）
 *
 * 全部接口由 SessionGuard 保护（仅本人数据），变更请求统一先 ensureCsrfToken()，
 * 与 series.ts / settings.ts 一致。
 */
import type {
  AdoptReviewAction,
  WeeklyReviewDto,
  ApplyTemplateInput,
  ApplyTodoTemplateInput,
  ApplyTodoTemplateResultDto,
  CheckinInput,
  CheckinResultDto,
  CreateTemplateInput,
  CreateTodoInput,
  CreateTodoTemplateInput,
  DailyEntryDto,
  DailyTemplateDto,
  DailyTodoTemplateDto,
  JournalDayDto,
  SaveDayInput,
  TodoItemDto,
  UpdateTemplateInput,
  UpdateTodoInput,
  UpdateTodoTemplateInput,
} from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

async function csrfHeaders(): Promise<Record<string, string>> {
  const token = await ensureCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

export async function claimJournalAutoOpen() {
  return api.post<{ open: boolean }>(
    "/journal/auto-open",
    { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    { headers: await csrfHeaders() },
  );
}

/** 保存当日正文（允许空串表示清空） */
export async function saveDay(day: string, input: SaveDayInput): Promise<DailyEntryDto> {
  const headers = await csrfHeaders();
  return api.put<DailyEntryDto>(`/journal/days/${encodeURIComponent(day)}`, input, { headers });
}

export function getDay(day: string, signal?: AbortSignal) {
  return api.get<JournalDayDto>(`/journal/days/${encodeURIComponent(day)}`, { signal });
}

/** 打卡 / 取消打卡；返回当天记录与重算后的统计 */
export async function toggleCheckin(
  day: string,
  input: CheckinInput,
): Promise<CheckinResultDto> {
  const headers = await csrfHeaders();
  return api.post<CheckinResultDto>(
    `/journal/days/${encodeURIComponent(day)}/checkin`,
    input,
    { headers },
  );
}

export async function createTodo(input: CreateTodoInput): Promise<TodoItemDto> {
  const headers = await csrfHeaders();
  return api.post<TodoItemDto>("/journal/todos", input, { headers });
}

export async function updateTodo(id: string, input: UpdateTodoInput): Promise<TodoItemDto> {
  const headers = await csrfHeaders();
  return api.patch<TodoItemDto>(`/journal/todos/${encodeURIComponent(id)}`, input, { headers });
}

export async function deleteTodo(id: string): Promise<void> {
  const headers = await csrfHeaders();
  await api.delete(`/journal/todos/${encodeURIComponent(id)}`, { headers });
}

export async function createTemplate(input: CreateTemplateInput): Promise<DailyTemplateDto> {
  const headers = await csrfHeaders();
  return api.post<DailyTemplateDto>("/journal/templates", input, { headers });
}

export async function updateTemplate(
  id: string,
  input: UpdateTemplateInput,
): Promise<DailyTemplateDto> {
  const headers = await csrfHeaders();
  return api.patch<DailyTemplateDto>(`/journal/templates/${encodeURIComponent(id)}`, input, {
    headers,
  });
}

export async function deleteTemplate(id: string): Promise<void> {
  const headers = await csrfHeaders();
  await api.delete(`/journal/templates/${encodeURIComponent(id)}`, { headers });
}

/** 把模板正文覆盖写入某一天（会覆盖当天已有正文，调用方负责确认） */
export async function applyTemplate(input: ApplyTemplateInput): Promise<DailyEntryDto> {
  const headers = await csrfHeaders();
  return api.post<DailyEntryDto>("/journal/templates/apply", input, { headers });
}

export async function createTodoTemplate(
  input: CreateTodoTemplateInput,
): Promise<DailyTodoTemplateDto> {
  const headers = await csrfHeaders();
  return api.post<DailyTodoTemplateDto>("/journal/todo-templates", input, { headers });
}

export async function updateTodoTemplate(
  id: string,
  input: UpdateTodoTemplateInput,
): Promise<DailyTodoTemplateDto> {
  const headers = await csrfHeaders();
  return api.patch<DailyTodoTemplateDto>(`/journal/todo-templates/${encodeURIComponent(id)}`, input, {
    headers,
  });
}

export async function deleteTodoTemplate(id: string): Promise<void> {
  const headers = await csrfHeaders();
  await api.delete(`/journal/todo-templates/${encodeURIComponent(id)}`, { headers });
}

/**
 * 把待办模板的条目追加到某一天：不会覆盖当天已有待办，
 * 已有「文本与时间段都相同」的未完成待办会被跳过（added / skipped 说明实际效果）。
 */
export async function applyTodoTemplate(
  input: ApplyTodoTemplateInput,
): Promise<ApplyTodoTemplateResultDto> {
  const headers = await csrfHeaders();
  return api.post<ApplyTodoTemplateResultDto>("/journal/todo-templates/apply", input, {
    headers,
  });
}

export function generateReview(weekStart: string) {
  return api.post<WeeklyReviewDto>("/journal/reviews/generate", { weekStart });
}

export function adoptReviewAction(input: AdoptReviewAction) {
  return api.post<WeeklyReviewDto>("/journal/reviews/actions", input);
}

export function deleteReview(weekStart: string) {
  return api.delete<WeeklyReviewDto>(`/journal/reviews/${encodeURIComponent(weekStart)}`);
}
