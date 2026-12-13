import { tool } from '@langchain/core/tools';
import { buildRouteSchema } from './supervisor.prompt.js';

/**
 * 路由结论的提取。
 *
 * 为什么不用 `model.withStructuredOutput()`：
 * 它的基类实现走「函数调用 + 解析 tool_call」这条固定路径，并且要求 tool_call 的参数
 * 严格符合 zod schema。实测 MiniMax（OpenAI 兼容端点）会把参数直接写成
 * `"journal-keeper"`（一个 JSON 字符串）而不是 `{"next":"journal-keeper"}`，
 * 于是在 schema 校验这一步就抛错 —— 而调用方的 catch 会把任何失败静默降级成 direct，
 * 表现是「子智能体永远不被调用」，日志里只有一行 warn。
 *
 * 这里改成自己声明工具、自己解析参数，并且对参数形态保持宽容：
 * - 对象 `{next, instruction, reason}`：标准形态；
 * - 字符串 `"journal-keeper"`：部分端点会把单个值塞进 arguments，当成 next 处理；
 * - 干脆没有 tool_call：退化成在正文里匹配候选名。
 *
 * 宽容不等于放松校验：next 是否是合法候选，最后仍由调用方按白名单判定。
 */

/** 路由工具的名字；模型只需要调用这一个工具 */
export const ROUTE_TOOL_NAME = 'select_agent';

export function buildRouteTool() {
  return tool(async () => ({ next: 'direct' }), {
    name: ROUTE_TOOL_NAME,
    description:
      '选择本轮由谁执行。必须调用本工具一次，且只调用一次；不要在正文里回答用户的问题。',
    schema: buildRouteSchema(),
  });
}

/** 路由参数：字段都是 unknown，因为端点给回来的形态不统一 */
export type RoutePayload = {
  next?: unknown;
  instruction?: unknown;
  reason?: unknown;
};

/**
 * 从模型回包里取出路由参数。
 *
 * 依次尝试：第一个 tool_call 的参数 → 模型正文里出现的候选名。
 * 都取不到就返回 null，由调用方降级成 direct。
 */
export function extractRoutePayload(message: unknown, allowed: readonly string[]): RoutePayload | null {
  const call = firstToolCall(message);
  if (call) {
    const payload = coerceArgs(call.args);
    if (payload) {
      return payload;
    }
  }
  return matchNextInText(textOf(message), allowed);
}

/** tool_call 的参数可能是对象、JSON 字符串，或干脆是一句裸值 */
function coerceArgs(args: unknown): RoutePayload | null {
  if (typeof args === 'string') {
    const trimmed = args.trim();
    if (!trimmed) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as RoutePayload;
      }
      if (typeof parsed === 'string') {
        return { next: parsed.trim() };
      }
    } catch {
      // 不是 JSON：当它是裸值（"journal-keeper"）用
    }
    return { next: stripQuotes(trimmed) };
  }
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    const record = args as Record<string, unknown>;
    // 空对象等于没给参数：交回上层走正文兜底，而不是得到一个没有 next 的结论
    return Object.keys(record).length > 0 ? (record as RoutePayload) : null;
  }
  if (Array.isArray(args) && args.length > 0) {
    return coerceArgs(args[0]);
  }
  return null;
}

/**
 * 正文兜底：模型有时直接在正文里写候选名，而不是调工具。
 *
 * 这也是「工具调用整条路都走不通」时的最后一道防线：
 * 不带工具再问一次，模型只会吐一个词，不会产生 tool_call，也就没有参数解析问题。
 */
export function extractNextFromText(text: string, allowed: readonly string[]): string | null {
  const payload = matchNextInText(text, allowed);
  return typeof payload?.next === 'string' ? payload.next : null;
}

/** 正文兜底：模型有时直接在正文里写候选名，而不是调工具 */
function matchNextInText(text: string, allowed: readonly string[]): RoutePayload | null {
  if (!text) {
    return null;
  }
  // 长的候选名优先，避免 'direct' 抢在更具体的名字前面命中
  const candidates = [...allowed].sort((a, b) => b.length - a.length);
  for (const candidate of candidates) {
    if (text.includes(candidate)) {
      return { next: candidate };
    }
  }
  return null;
}

function firstToolCall(message: unknown): { args?: unknown } | null {
  const source = message as { tool_calls?: unknown; toolCalls?: unknown } | null;
  const calls = source?.tool_calls ?? source?.toolCalls;
  if (!Array.isArray(calls) || calls.length === 0) {
    return null;
  }
  const first = calls[0] as { args?: unknown; arguments?: unknown };
  return { args: first?.args ?? first?.arguments };
}

function textOf(message: unknown): string {
  const content = (message as { content?: unknown } | null)?.content;
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : String((part as { text?: unknown })?.text ?? '')))
      .join(' ');
  }
  return '';
}

function stripQuotes(value: string): string {
  return value.replace(/^["']|["']$/g, '').trim();
}
