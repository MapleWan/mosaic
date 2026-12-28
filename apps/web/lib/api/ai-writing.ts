/**
 * AI 辅助写作（编辑器侧）——摘要生成 + URL 别名/标签生成 + 封面生成。
 *
 * 端点：POST /posts/summarize、POST /posts/ai-metadata 与 POST /posts/ai-cover，
 * 一次性 JSON，不进 SSE。语义：只把候选内容回给前端，不写 posts 表；
 * 用户点「采纳」时才通过 meta.summary / meta.slug / meta.tagNames / meta.cover
 * 写入编辑器表单（仍需保存才落库）。未配模型时后端抛 503
 * （AGENT_MODEL_UNAVAILABLE），上游失败 / 空输出抛 502（LLM_UPSTREAM_ERROR）。
 * 封面的例外：生成的图会立即转存图片库（临时链接约 24h 失效），
 * 未采纳的图用户可在图片库里删除。
 */
import type {
  AiCoverInput,
  AiCoverResultDto,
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

/**
 * AI 生成封面：标题 + 摘要 → 文生图 → 转存图片库，回可直接采纳的 ImageDto。
 *
 * 生图 + 转存可能跑 1~2 分钟（服务端生图超时 120s + 下载 60s），
 * 前端给 200s 的兜底超时，避免浏览器永远转圈。
 */
export async function generatePostCover(input: AiCoverInput): Promise<AiCoverResultDto> {
  const token = await ensureCsrfToken();
  return api.post<AiCoverResultDto>("/posts/ai-cover", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
    signal: AbortSignal.timeout(200_000),
  });
}
