import { AGENT_LIMITS } from '@maple/shared';

/**
 * 预览文本：审计与 SSE 事件里只出现截断后的片段，绝不落完整正文或凭据。
 * 工具层与审计层共用同一份实现，避免「这里截 500、那里截 1000」的口径漂移。
 */
export function previewText(value: unknown, maxChars: number = AGENT_LIMITS.previewChars): string {
  if (value === null || value === undefined) {
    return '';
  }
  const text = typeof value === 'string' ? value : safeJson(value);
  return text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`;
}

export function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    // 循环引用 / BigInt 之类的脏对象：退化成 String()，不抛
    return String(value);
  }
}
