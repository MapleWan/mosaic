/**
 * AI 辅助写作（编辑器侧）——摘要生成 + URL 别名/标签生成。
 *
 * 端点：POST /posts/summarize 与 POST /posts/ai-metadata，一次性 JSON，不进 SSE。
 * 语义：只把候选内容回给前端，不落库；用户点「采纳」时才通过 meta.summary / meta.slug /
 * meta.tagNames 走既有自动保存路径写入 posts 表。未配 LLM 时后端抛 503
 * （AGENT_MODEL_UNAVAILABLE），上游失败 / 空输出抛 502（LLM_UPSTREAM_ERROR）。
 */
import type {
  AiMetadataInput,
  AiMetadataResultDto,
  SummarizePostInput,
  SummarizePostResultDto,
} from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

export async function summarizePost(
  input: SummarizePostInput,
): Promise<SummarizePostResultDto> {
  const token = await ensureCsrfToken();
  return api.post<SummarizePostResultDto>("/posts/summarize", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

/** AI 生成的 URL 别名 + 标签候选 */
export async function suggestPostMetadata(
  input: AiMetadataInput,
): Promise<AiMetadataResultDto> {
  const token = await ensureCsrfToken();
  return api.post<AiMetadataResultDto>("/posts/ai-metadata", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}
