/**
 * 从模型回包里的 token 用量。
 *
 * 三家供应商经 LangChain 归一后可能落在三个位置，缺一不可：
 * - `usage_metadata`：LangChain v1 的标准字段（ChatOpenAI 开了 streamUsage 时在最后的 chunk 上）；
 * - `response_metadata.usage`：OpenAI 原始字段名；
 * - `response_metadata.tokenUsage`：驼峰版，部分兼容端点会回这个。
 * 全都读不到时返回 0 —— 预算要靠步数与墙钟兜底，不能因为上游不报 usage 就放开跑。
 */
export type MessageUsage = { input: number; output: number };

const ZERO: MessageUsage = { input: 0, output: 0 };

export function readMessageUsage(message: unknown): MessageUsage {
  const source = asRecord(message);
  if (!source) {
    return ZERO;
  }

  const standard = asRecord(source.usage_metadata);
  if (standard) {
    const input = toInt(standard.input_tokens ?? standard.prompt_tokens);
    const output = toInt(standard.output_tokens ?? standard.completion_tokens);
    if (input || output) {
      return { input, output };
    }
  }

  const metadata = asRecord(source.response_metadata);
  const nested = asRecord(metadata?.usage) ?? asRecord(metadata?.tokenUsage);
  if (nested) {
    return {
      input: toInt(nested.input_tokens ?? nested.prompt_tokens),
      output: toInt(nested.output_tokens ?? nested.completion_tokens),
    };
  }

  return ZERO;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function toInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}
