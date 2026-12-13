import type { BaseMessage } from '@langchain/core/messages';

/**
 * 上下文裁剪。
 *
 * 只在「安全边界」处切：一条 AIMessage 带 tool_calls 时，紧随其后的 ToolMessage 必须与它同生共死，
 * 否则 OpenAI 兼容端点会直接 400（tool message 找不到对应的调用）。所以从后往前攒到预算内之后，
 * 再往前推到最近一条 HumanMessage 作为起点。
 *
 * 推不出安全边界时宁可整段发过去：多花 token 是可修复的成本，请求被上游拒绝是故障。
 */
export function trimMessages(messages: BaseMessage[], maxChars: number): BaseMessage[] {
  if (messages.length === 0) {
    return messages;
  }
  const sizes = messages.map(measure);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= maxChars) {
    return messages;
  }

  let start = messages.length - 1;
  let kept = sizes[start] ?? 0;
  while (start > 0 && kept + (sizes[start - 1] ?? 0) <= maxChars) {
    start -= 1;
    kept += sizes[start] ?? 0;
  }

  // 往前推到一条用户消息，保证不从 tool 调用组中间切开
  while (start < messages.length - 1 && roleOf(messages[start]) !== 'human') {
    start += 1;
  }
  if (roleOf(messages[start]) !== 'human') {
    // 整段里没有可切的安全边界（例如全是工具往返），保持原样
    return messages;
  }
  return messages.slice(start);
}

function roleOf(message: BaseMessage | undefined): string | null {
  return message?.getType?.() ?? null;
}

function measure(message: BaseMessage): number {
  const content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
  const toolCalls = (message as { tool_calls?: unknown[] }).tool_calls;
  return content.length + (toolCalls ? JSON.stringify(toolCalls).length : 0);
}
