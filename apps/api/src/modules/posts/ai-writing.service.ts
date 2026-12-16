import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import {
  ErrorCode,
  MAX_AI_SUMMARIZE_INPUT_CHARS,
  MAX_AI_SUMMARY_OUTPUT_CHARS,
  type SummarizePostInput,
  type SummarizePostResultDto,
  type Viewer,
} from '@maple/shared';
import { ChatModelFactory } from '../llm/chat-model.factory.js';

/**
 * AI 辅助写作：目前只承载「摘要生成」。
 *
 * 与 agents 模块的分工：那边是带工具、提案、审计、SSE 的多轮会话；这里是一次性的
 * 编辑器辅助动作——用户点按钮、拿一段候选文本、决定是否采纳。不建 run、不落库、
 * 不进历史会话，因此不复用 supervisor 图，只走 ChatModelFactory 单轮 invoke。
 *
 * 内容来源是「当前编辑器正文」而不是「服务端已保存的文章」：自动保存有 1.5s 防抖，
 * 用户点按钮时正文很可能还没落库；从库里读会拿到旧内容，体验比截断更糟。
 */

/** 剥掉 Markdown 标记后正文至少要有这么多有效字符才值得走一次 LLM */
const MIN_MEANINGFUL_CHARS = 20;
/**
 * 上下文换算取 1 token ≈ 2 chars：中英混合场景的保守估算（纯英文能到 4，纯中文约 1.5）。
 * 偏保守只会少用一些窗口，不会让上游 400；反过来估小了才是故障。
 */
const CHARS_PER_TOKEN = 2;
/** 给 system prompt + title + 输出 + tokenizer 误差留的余量 */
const RESERVED_TOKENS = 1_024;
/** 单次调用的兜底超时：120 字摘要用不到 30s，卡住就直接失败让用户重试 */
const INVOKE_TIMEOUT_MS = 30_000;
/** 上游返回至少这么多字才算「真的给出了摘要」；短于此视为空输出 */
const MIN_OUTPUT_CHARS = 10;

const SYSTEM_PROMPT = [
  '你是一个中文博客的摘要助手。给用户提供的 Markdown 文章写一段摘要，',
  '用于文章列表卡片与 SEO 描述。',
  '',
  '硬性要求：',
  '- 60 到 120 个汉字之间',
  '- 陈述这篇文章讲了什么，不做评价',
  '- 不出现「我」「本文」「作者」等第一/元指代',
  '- 不复述标题',
  '- 不用引号包裹，不加「摘要：」等前缀',
  '- 只输出摘要正文一段，不要有任何解释',
].join('\n');

@Injectable()
export class AiWritingService {
  private readonly logger = new Logger(AiWritingService.name);

  constructor(private readonly chatModels: ChatModelFactory) {}

  async summarize(
    viewer: Viewer,
    input: SummarizePostInput,
    signal?: AbortSignal,
  ): Promise<SummarizePostResultDto> {
    const userId = viewer.user?.id;
    if (!viewer.authenticated || !userId) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '请先登录',
      });
    }

    // 客户端应已按 MAX_AI_SUMMARIZE_INPUT_CHARS 截过；服务端再兜一层防绕过
    const rawContent = input.contentMd.slice(0, MAX_AI_SUMMARIZE_INPUT_CHARS);

    // 图片先剥占位符再算长度：base64 data URL 一张能吃几十 KB 但对摘要毫无帮助，
    // 沿用 graph/trim.ts 的教训——度量必须反映模型真实开销，不能按传输体积。
    const stripped = stripMarkdownImages(rawContent);
    if (countMeaningfulChars(stripped) < MIN_MEANINGFUL_CHARS) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '正文太短，先写点内容再生成摘要',
      });
    }

    // 先解析凭据（未配模型时这里抛 503，沿用 llm-model-config 的引导文案），
    // 拿到 contextWindow 后再决定实际能塞给模型多少字符。
    const handle = await this.chatModels.create({
      userId,
      modelConfigId: input.modelConfigId,
      streaming: false,
    });
    const content = truncateForContext(stripped, handle.meta.contextWindow);

    const invokeSignal = mergeSignal(signal, INVOKE_TIMEOUT_MS);
    let raw: string;
    try {
      const response = await handle.model.invoke(
        [
          new SystemMessage(SYSTEM_PROMPT),
          new HumanMessage(
            `标题：${input.title.trim()}\n\n` +
              '正文（Markdown，长文可能被截断）：\n' +
              content,
          ),
        ],
        { signal: invokeSignal },
      );
      raw = typeof response.content === 'string'
        ? response.content
        : Array.isArray(response.content)
          ? response.content
              .map((part) => (typeof part === 'string' ? part : (part as { text?: string }).text ?? ''))
              .join('')
          : '';
    } catch (error) {
      // 502 与 503 的分工：503 是「没配模型」（chatModels.create 抛出，不进这里）；
      // 502 是「模型配好了但这次调用失败」——上游 4xx / 网络断 / 超时都归到这里。
      this.logger.warn(
        `AI 摘要调用失败 user=${userId} model=${handle.meta.modelId}: ${(error as Error)?.message ?? error}`,
      );
      throw new BadGatewayException({
        statusCode: 502,
        code: ErrorCode.LLM_UPSTREAM_ERROR,
        message: '模型暂时没有返回，请重试或换一个模型',
      });
    }

    const summary = normalizeSummary(raw);
    if (summary.length < MIN_OUTPUT_CHARS) {
      throw new BadGatewayException({
        statusCode: 502,
        code: ErrorCode.LLM_UPSTREAM_ERROR,
        message: '模型没能给出有效摘要，请重试或换一个模型',
      });
    }

    return {
      summary,
      model: {
        id: handle.meta.configId,
        displayName: handle.meta.modelId,
        provider: handle.meta.provider,
      },
    };
  }
}

/**
 * Markdown 图片块换成 `[图片: alt]` 占位。
 * 只处理 `![alt](url)` 语法；HTML `<img>` 少见，且用户既然贴了 base64 通常走 Markdown。
 */
function stripMarkdownImages(markdown: string): string {
  return markdown.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_match, alt: string) => {
    const label = alt.trim();
    return label ? `[图片: ${label}]` : '[图片]';
  });
}

/** 粗略统计有效字符数：去掉常见 Markdown 标记与空白 */
function countMeaningfulChars(markdown: string): number {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/^[#>\-*+]\s+/gm, ' ')
    .replace(/[*_~]/g, '');
  return text.replace(/\s+/g, '').length;
}

/** 按模型 contextWindow 折算到字符预算；小窗口模型至少留 2000 字符兜底 */
function truncateForContext(markdown: string, contextWindow: number): string {
  const budget = Math.max(2_000, (contextWindow - RESERVED_TOKENS) * CHARS_PER_TOKEN);
  return markdown.length > budget ? markdown.slice(0, budget) : markdown;
}

/**
 * 上游返回的字符串常常带噪声：首尾引号、"摘要：" 前缀、段落换行。
 * 建议卡要直接展示成一段可读文本，同时会被写进 meta.summary（Textarea maxLength=500）。
 */
function normalizeSummary(raw: string): string {
  let text = raw.trim();
  const quote = /[\s"'`\u201c\u201d\u2018\u2019\u300c\u300d\u300e\u300f]/;
  // 反复剥首尾引号，兼容 `"` `“”` `‘’` `「」` `『』`；有的模型会把「摘要：」写在引号内，
  // 因此剥前缀之后要再补一轮，避免剥完前缀露出的引号没人处理。
  const stripQuotes = () => {
    while (text.length && quote.test(text[0]!)) text = text.slice(1);
    while (text.length && quote.test(text[text.length - 1]!)) text = text.slice(0, -1);
  };
  stripQuotes();
  // 剥 "摘要：" / "Summary:" 之类的前缀（有的模型会自作聪明加标签）
  text = text.replace(/^(摘要|summary)\s*[:：]\s*/i, '');
  stripQuotes();
  // 段落合并成一行，Textarea 与卡片都按单段展示
  text = text.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > MAX_AI_SUMMARY_OUTPUT_CHARS ? text.slice(0, MAX_AI_SUMMARY_OUTPUT_CHARS) : text;
}

/** 与 safe-fetch 同款：调用方 signal 与超时合并，Node 20.3+ 起 AbortSignal.any 可用 */
function mergeSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
