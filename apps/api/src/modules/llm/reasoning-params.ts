import {
  resolveLlmReasoningCapability,
  type LlmProvider,
  type LlmReasoningEffort,
} from '@maple/shared';

/**
 * 思考强度参数映射：把统一的 `LlmReasoningEffort` 翻译成各家 chat/completions 的 body 字段。
 *
 * 原则（与「思考强度统一枚举，不透传原生值」这条既有决策一致）：
 * - `auto` 恒不下发，交给模型默认；
 * - 具体档位只有在 `resolveLlmReasoningCapability().supportedLevels` 里命中时才下发
 *   `reasoning_effort`；
 * - `none` 只对**文档明确支持关闭思考**的供应商下发其专属开关，其余一律丢弃。
 *
 * 宁可少发一个参数，也不要发一个让上游直接 400 的参数——用户在界面里选了档位，
 * 结果整轮对话跑不起来，比「这一档没生效」糟糕得多。
 */

/**
 * 各供应商「关闭思考」的请求体写法（2026-12 依据各家文档）。
 * 不在这张表里的供应商，即使 capability 说能关，也不下发——避免猜参数名。
 */
const THINKING_DISABLE_PARAMS: Partial<Record<LlmProvider, Record<string, unknown>>> = {
  // DashScope 兼容模式：布尔开关
  qianwen: { enable_thinking: false },
  // DeepSeek / MiniMax：thinking.type
  deepseek: { thinking: { type: 'disabled' } },
  minimax: { thinking: { type: 'disabled' } },
};

export type ReasoningParamsInput = {
  provider: LlmProvider;
  modelId: string;
  effort: LlmReasoningEffort;
};

/**
 * 返回可直接合并进 ChatOpenAI `modelKwargs` 的键值对。
 * 空对象表示「这一轮不带任何思考参数」。
 */
export function resolveReasoningParams(input: ReasoningParamsInput): Record<string, unknown> {
  if (input.effort === 'auto') return {};

  const capability = resolveLlmReasoningCapability(input.provider, input.modelId);

  if (input.effort === 'none') {
    if (!capability.canDisableThinking) return {};
    return { ...(THINKING_DISABLE_PARAMS[input.provider] ?? {}) };
  }

  // openai_compatible 的 supportedLevels 恒为空（无法预知端点行为），自然走这条丢弃分支
  if (!capability.supportedLevels.includes(input.effort)) return {};
  return { reasoning_effort: input.effort };
}

/** 实际下发了哪个思考参数——写审计与「测试结果」回显时用，别让排查靠猜 */
export function describeReasoningParams(params: Record<string, unknown>): string | null {
  const keys = Object.keys(params);
  return keys.length > 0 ? keys.join(',') : null;
}
