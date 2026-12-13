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

/**
 * 提案入参的预览：递归拷贝一份，超长的字符串截断。
 *
 * 用户要在提案卡上看到「到底要写什么」，所以日志草稿不能像审计那样截到 500 字；
 * 但 20 万字的正文也不该原样塞进 SSE 帧里（帧大小、断连、浏览器内存都扛不住）。
 * 这里按「单个字符串 4000 字」截断，够看清草稿结构又不至于把连接撑爆。
 */
export function previewArgs(value: unknown, maxStringChars = 4_000): unknown {
  return truncateDeep(value, maxStringChars, 0);
}

function truncateDeep(value: unknown, maxStringChars: number, depth: number): unknown {
  // 深度上限：入参来自工具 schema，结构是有限的，但多一层保险不亏
  if (depth > 6) {
    return '…';
  }
  if (typeof value === 'string') {
    return value.length > maxStringChars ? `${value.slice(0, maxStringChars)}…` : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => truncateDeep(item, maxStringChars, depth + 1));
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = truncateDeep(item, maxStringChars, depth + 1);
    }
    return result;
  }
  return value;
}
