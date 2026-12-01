/**
 * Markdown 导入的浏览器端接口。
 *
 * - preview：multipart（spaceId + files，字段名固定），先由 API 解析 frontmatter 并判重；
 *   服务端限制是「单文件 1MB、整批 8MB」，前端预检与文案必须同源，
 *   否则用户会在下一步才被打回；
 * - commit：JSON（spaceId + 选中的完整预览项），可重复执行，重复项计 skipped；
 *   单次 commit 没有独立限额，超大会撞 API 的 12MB body 限制（或 8M 字符校验），
 *   所以提交前按估算字节数自动分批（约 8MB/批），并汇总 created/skipped/failed。
 */
import type {
  ImportCommitInput,
  ImportPreviewItem,
  ImportPreviewResult,
  ImportResult,
} from "@maple/shared";

import { ApiClientError, CSRF_HEADER, api, ensureCsrfToken } from "./client";

/** 与 apps/api import-limits.util 的限制保持一致，用于前端预检 */
export const IMPORT_MAX_FILES = 50;
export const IMPORT_MAX_FILE_BYTES = 1 * 1024 * 1024;
/** 整批文件总字节上限（预览阶段） */
export const IMPORT_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
/** 单批 commit 请求体估算上限：给 JSON 包装留余量，避免撞 12MB body 限制 */
export const IMPORT_COMMIT_MAX_BYTES = 8 * 1024 * 1024;
/** 服务端按字符数校验整批正文：分批时同时卡住，避免批次内直接 422 */
export const IMPORT_COMMIT_MAX_CONTENT_LENGTH = 8_000_000;

export const IMPORT_ACCEPT = ".md,.markdown,text/markdown";

async function mutationHeaders(): Promise<Record<string, string>> {
  const token = await ensureCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

/**
 * 把 413（Payload Too Large）换成用户能理解的文案：
 * 默认的「请求失败（413）」不说明发生了什么，用户只会反复重试。
 */
function asReadableImportError(error: unknown): unknown {
  if (error instanceof ApiClientError && error.status === 413) {
    return new ApiClientError(
      413,
      error.code,
      "导入内容过大，已超过服务端单次请求上限，请减少文件（建议 10~20 篇一批）后重试",
      error.details,
    );
  }
  return error;
}

export async function previewImport(
  spaceId: string,
  files: File[],
): Promise<ImportPreviewResult> {
  const form = new FormData();
  form.append("spaceId", spaceId);
  for (const file of files) {
    form.append("files", file);
  }

  try {
    return await api.post<ImportPreviewResult>("/import/preview", form, {
      headers: await mutationHeaders(),
    });
  } catch (error) {
    throw asReadableImportError(error);
  }
}

export async function commitImport(input: ImportCommitInput): Promise<ImportResult> {
  try {
    return await api.post<ImportResult>("/import/commit", input, {
      headers: await mutationHeaders(),
    });
  } catch (error) {
    throw asReadableImportError(error);
  }
}

/** 估算一批 commit 请求体的字节数（与 fetch 序列化后的体积同源） */
export function estimateCommitBytes(items: ImportPreviewItem[]): number {
  return new Blob([JSON.stringify({ spaceId: "", items })]).size;
}

export type ImportBatchProgress = { done: number; total: number; batches: number };
export type ImportBatchResult = ImportResult & { batches: number };

/**
 * 按「单批估算 < IMPORT_COMMIT_MAX_BYTES 且正文总字符 < 8M」分组提交。
 * 返回汇总结果（created/skipped/failed 累加），通过 onProgress 报告进度。
 */
export async function commitImportInBatches(
  spaceId: string,
  items: ImportPreviewItem[],
  onProgress?: (progress: ImportBatchProgress) => void,
): Promise<ImportBatchResult> {
  const total = items.length;
  const merged: ImportBatchResult = { created: 0, skipped: 0, failed: [], batches: 0 };
  if (total === 0) return merged;

  const batches: ImportPreviewItem[][] = [];
  let current: ImportPreviewItem[] = [];
  let currentBytes = 0;
  let currentChars = 0;

  for (const item of items) {
    const itemBytes = new Blob([JSON.stringify(item)]).size;
    const itemChars = item.contentMd.length;
    const wouldOverflow =
      current.length > 0 &&
      (currentBytes + itemBytes > IMPORT_COMMIT_MAX_BYTES ||
        currentChars + itemChars > IMPORT_COMMIT_MAX_CONTENT_LENGTH);
    if (wouldOverflow) {
      batches.push(current);
      current = [];
      currentBytes = 0;
      currentChars = 0;
    }
    current.push(item);
    currentBytes += itemBytes;
    currentChars += itemChars;
  }
  if (current.length > 0) batches.push(current);

  merged.batches = batches.length;
  let done = 0;
  for (const batch of batches) {
    const result = await commitImport({ spaceId, items: batch });
    merged.created += result.created;
    merged.skipped += result.skipped;
    merged.failed.push(...result.failed);
    done += batch.length;
    onProgress?.({ done, total, batches: batches.length });
  }
  return merged;
}
