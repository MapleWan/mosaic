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
  MAX_AI_METADATA_INPUT_CHARS,
  MAX_AI_METADATA_TAG_LENGTH,
  MAX_AI_METADATA_TAGS,
  MAX_AI_SUMMARIZE_INPUT_CHARS,
  MAX_AI_SUMMARY_OUTPUT_CHARS,
  type AiMetadataInput,
  type AiMetadataResultDto,
  type SummarizePostInput,
  type SummarizePostResultDto,
  type Viewer,
} from '@maple/shared';
import { ChatModelFactory } from '../llm/chat-model.factory.js';
import { randomSlug, slugifyName } from '../../common/slug/slug.util.js';

/**
 * AI 辅助写作：编辑器内置的一次性辅助动作（摘要生成、别名 + 标签生成）。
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

/**
 * 别名 + 标签生成的 system prompt。
 *
 * 要求模型输出 JSON 而不是散文：这两个字段都要落库，必须能稳定解析。
 * 模型偶尔会加代码块围栏或前后解说，解析层做了容错（见 extractJsonObject）。
 */
const METADATA_SYSTEM_PROMPT = [
  '你是一个中文博客的元信息助手。根据用户提供的标题与正文，生成文章的 URL 别名与标签。',
  '',
  '硬性要求：',
  '- 只输出一个 JSON 对象，不要输出任何解释文字',
  '- slug：小写英文与连字符，2 到 5 个词，概括文章主题；不要包含日期、序号与站点名',
  '- tags：3 到 5 个标签，用于分类检索；优先复用「已有标签」里的名称，没有合适的才新造',
  '- 单个标签不超过 20 个字符',
  '',
  '输出格式：',
  '{"slug": "example-slug", "tags": ["标签一", "标签二"]}',
].join('\n');

/** AI 建议的标签数量下限：一个都没有等于没给建议 */
const MIN_SUGGESTED_TAGS = 1;
/** 已有标签提示里最多列多少个：太多会挤掉正文预算 */
const MAX_EXISTING_TAGS_IN_PROMPT = 60;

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

  /**
   * 生成 URL 别名与标签候选。
   *
   * 与 summarize 的差别：这里要回两样结构化数据（slug + tags[]），所以 prompt 要求
   * 模型输出 JSON，而不是纯文本；解析失败当作上游失败（502）而不是回空结果。
   *
   * 模型产出的 slug / 标签都不可信，必须在服务端归一化后才能回给前端：
   * - slug：走 slugifyName（中文转拼音 + 压字符集），确保符合 SlugSchema；
   *   转写不出内容时回退到标题派生，再不行用随机 slug。
   * - 标签：去空白、去重复、限长、限量，空标签直接丢弃。
   */
  async suggestMetadata(
    viewer: Viewer,
    input: AiMetadataInput,
    signal?: AbortSignal,
  ): Promise<AiMetadataResultDto> {
    const userId = viewer.user?.id;
    if (!viewer.authenticated || !userId) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '请先登录',
      });
    }

    const title = input.title.trim();
    if (!title) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '标题不能为空',
      });
    }

    const rawContent = input.contentMd.slice(0, MAX_AI_METADATA_INPUT_CHARS);
    const stripped = stripMarkdownImages(rawContent);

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
          new SystemMessage(METADATA_SYSTEM_PROMPT),
          new HumanMessage(buildMetadataPrompt(title, content, input.existingTags)),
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
      this.logger.warn(
        `AI 别名/标签生成调用失败 user=${userId} model=${handle.meta.modelId}: ${(error as Error)?.message ?? error}`,
      );
      throw new BadGatewayException({
        statusCode: 502,
        code: ErrorCode.LLM_UPSTREAM_ERROR,
        message: '模型暂时没有返回，请重试或换一个模型',
      });
    }

    const parsed = parseMetadataPayload(raw);
    if (!parsed) {
      throw new BadGatewayException({
        statusCode: 502,
        code: ErrorCode.LLM_UPSTREAM_ERROR,
        message: '模型没能给出有效的别名与标签，请重试或换一个模型',
      });
    }

    const slug = normalizeGeneratedSlug(parsed.slug, title);
    const tags = normalizeGeneratedTags(parsed.tags);
    if (tags.length < MIN_SUGGESTED_TAGS) {
      throw new BadGatewayException({
        statusCode: 502,
        code: ErrorCode.LLM_UPSTREAM_ERROR,
        message: '模型没能给出有效标签，请重试或换一个模型',
      });
    }

    return {
      slug,
      tags,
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

/**
 * 组装别名/标签生成的用户消息。
 *
 * 「已有标签」列在正文之前：模型优先复用已有标签能避免同一空间被切出一堆近义标签，
 * 但它只是建议，最终仍由用户在编辑器里点选采纳。
 */
function buildMetadataPrompt(
  title: string,
  contentMd: string,
  existingTags: string[] | undefined,
): string {
  const lines: string[] = [`标题：${title}`];

  const tags = (existingTags ?? [])
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, MAX_EXISTING_TAGS_IN_PROMPT);
  if (tags.length > 0) {
    lines.push('', `已有标签（优先复用）：${tags.join('、')}`);
  }

  if (contentMd.trim()) {
    lines.push('', '正文（Markdown，长文可能被截断）：', contentMd);
  } else {
    lines.push('', '正文为空，请只根据标题判断主题。');
  }

  lines.push('', '请只输出 JSON：{"slug": "...", "tags": ["...", "..."]}');
  return lines.join('\n');
}

/**
 * 从模型输出里抠出 JSON 对象。
 *
 * 实测模型会加代码块围栏、前后解说、中文引号与尾逗号，因此这里：
 * 1. 去掉 ``` 围栏；
 * 2. 取第一个 `{` 到最后一个 `}` 的切片；
 * 3. 去掉尾逗号后 JSON.parse。
 *
 * 解析失败返回 null，由调用方转 502。
 */
function parseMetadataPayload(raw: string): { slug?: string; tags?: string[] } | null {
  const text = raw.trim();
  if (!text) return null;

  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  const slice = unfenced.slice(start, end + 1);
  // 尾逗号容错：{"a":1,} 不是合法 JSON
  const repaired = slice.replace(/,\s*([}\]])/g, '$1');

  let parsed: unknown;
  try {
    parsed = JSON.parse(repaired);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const record = parsed as Record<string, unknown>;
  const slug = typeof record.slug === 'string' ? record.slug : undefined;
  const tags = Array.isArray(record.tags)
    ? record.tags.filter((item): item is string => typeof item === 'string')
    : undefined;

  if (!slug && !tags) return null;
  return { slug, tags };
}

/**
 * 归一化模型给的别名，确保最终符合 SlugSchema（小写字母数字 + 单连字符）。
 *
 * 模型一般直接给英文 slug，但偶尔会写成中文或带空格；slugifyName 会先转拼音再压字符集。
 * 完全压不出内容时依次回退到标题派生、随机 slug。
 */
function normalizeGeneratedSlug(raw: string | undefined, title: string): string {
  const candidates = [raw ?? '', title];
  for (const candidate of candidates) {
    const slug = slugifyName(candidate.trim());
    if (slug) return slug;
  }
  return randomSlug('post');
}

/**
 * 归一化模型给的标签：去首尾空白、去重复（大小写不敏感）、限长、限量。
 *
 * 标签名不要求 ASCII：中文标签是站内主流，前端与服务端按名称 upsert。
 */
function normalizeGeneratedTags(raw: string[] | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const name = item.trim().slice(0, MAX_AI_METADATA_TAG_LENGTH);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
    if (result.length >= MAX_AI_METADATA_TAGS) break;
  }
  return result;
}
