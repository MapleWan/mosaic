/**
 * 生图上游响应的公共解析工具。
 *
 * 「测试模型」与「封面生成」调的是同一套 MiniMax 端点，错误形态也一致
 * （OpenAI 系 { error: { message } } / MiniMax 原生 { base_resp: { status_msg } }），
 * 解析容错必须同一份实现，避免两条链路对同一个上游错误给出不同结论。
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function pickString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/**
 * 从上游错误体里抽一句人能看懂的原因。
 *
 * 各家格式不一：OpenAI 系是 { error: { message } }，MiniMax 原生是 { base_resp: { status_msg } }，
 * 也有直接 { message } 的；都不匹配就退回首段文本，绝不把整份响应体甩给前端。
 */
export function summarizeUpstreamError(text: string, maxChars: number): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) {
      const error = isRecord(parsed.error) ? parsed.error : null;
      const baseResp = isRecord(parsed.base_resp) ? parsed.base_resp : null;
      const message =
        pickString(error?.message) ??
        pickString(baseResp?.status_msg) ??
        pickString(parsed.message) ??
        pickString(error?.code);
      if (message) return truncate(message, maxChars);
    }
  } catch {
    // 不是 JSON：走下面的纯文本降级
  }
  const flattened = text.replace(/\s+/g, ' ').trim();
  return flattened ? truncate(flattened, maxChars) : '未知错误';
}

/**
 * 从成功响应里取图片数据：URL 优先，base64 兜底。
 *
 * 两种形态：原生 { data: { image_urls: [...] } }；OpenAI 兼容 { data: [{ url | b64_json }] }。
 * 返回 null 表示响应里没有任何图片数据。
 */
export function extractGeneratedImage(
  parsed: Record<string, unknown>,
): { imageUrl: string | null; b64: string | null } | null {
  const data = parsed.data;
  const nativeUrls = isRecord(data) && Array.isArray(data.image_urls) ? data.image_urls : null;
  const firstItem =
    Array.isArray(data) && data.length > 0 && isRecord(data[0]) ? data[0] : null;
  const imageUrl = pickString(nativeUrls?.[0]) ?? pickString(firstItem?.url);
  const b64 = pickString(firstItem?.b64_json);
  if (!imageUrl && !b64) return null;
  return { imageUrl, b64 };
}