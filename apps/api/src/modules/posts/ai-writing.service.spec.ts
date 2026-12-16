import {
  BadGatewayException,
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_AI_SUMMARIZE_INPUT_CHARS,
  MAX_AI_SUMMARY_OUTPUT_CHARS,
  type SummarizePostInput,
  type Viewer,
} from '@maple/shared';
import type { ChatModelFactory, ChatModelHandle } from '../llm/chat-model.factory.js';
import { AiWritingService } from './ai-writing.service.js';

/**
 * 编辑器 AI 摘要端点的服务层单测。
 *
 * 钉住三件事：
 * - 上下文截断按 handle.meta.contextWindow 动态折算，而不是硬编码到某个数字；
 * - Markdown 图片（尤其 base64 data URL）必须在截断之前剥成占位符——否则 50KB
 *   的一张图会挤掉真正的正文；
 * - 上游输出的引号 / "摘要：" 前缀 / 空字符串等噪声都在服务层归一化，前端
 *   拿到的一定是一段可以直接塞进 Textarea 的纯文本。
 */

const VIEWER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-1', username: 'admin' },
};

const ANON_VIEWER: Viewer = { authenticated: false, canEdit: false };

/** 至少 20 个有效字符才不会被「正文太短」挡住；给一个可读的默认正文 */
const DEFAULT_CONTENT = '这是一篇讲 zhparser 分词踩坑经历的技术笔记，从环境准备讲到索引重建。';

function makeInput(overrides: Partial<SummarizePostInput> = {}): SummarizePostInput {
  return {
    title: 'zhparser 分词踩坑',
    contentMd: DEFAULT_CONTENT,
    ...overrides,
  };
}

type Harness = {
  service: AiWritingService;
  invoke: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
};

function createHarness(options: {
  contextWindow?: number;
  /** 覆盖默认 handle，用于模拟未配模型等 create 抛错场景 */
  createImpl?: () => Promise<ChatModelHandle>;
  /** invoke 返回的原始字符串；默认给一段合规摘要 */
  reply?: string;
  /** invoke 抛错时启用 */
  invokeError?: unknown;
} = {}): Harness {
  const reply =
    options.reply ??
    '本文从 zhparser 依赖安装讲起，逐步说明编译参数、字典热更新与索引重建顺序，最后给出一次真实排障过程。';
  const invoke = options.invokeError
    ? vi.fn(async () => {
        throw options.invokeError;
      })
    : vi.fn(async () => ({ content: reply }));
  const handle = {
    model: { invoke },
    meta: {
      configId: 'cfg-1',
      provider: 'openai',
      modelId: 'gpt-test',
      baseUrl: 'https://example.test/v1',
      reasoningEffort: 'auto',
      contextWindow: options.contextWindow ?? 128_000,
      reasoningParamKeys: null,
    },
  } as unknown as ChatModelHandle;
  const create = vi.fn(
    options.createImpl ?? (async () => handle),
  );
  const factory = { create } as unknown as ChatModelFactory;
  return { service: new AiWritingService(factory), invoke, create };
}

describe('AiWritingService.summarize：鉴权与前置校验', () => {
  it('未登录一律 401，不去解析凭据', async () => {
    const { service, create } = createHarness();
    await expect(service.summarize(ANON_VIEWER, makeInput())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('正文剥掉 Markdown 后 <20 字 → 400，且不调模型', async () => {
    const { service, invoke } = createHarness();
    await expect(
      service.summarize(VIEWER, makeInput({ contentMd: '# hi\n太短' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('全是图片没有正文 → 剥完有效字符不足，同样 400', async () => {
    const bigImage = '![cover](data:image/png;base64,' + 'A'.repeat(50_000) + ')';
    const { service, create } = createHarness();
    await expect(
      service.summarize(VIEWER, makeInput({ contentMd: bigImage })),
    ).rejects.toBeInstanceOf(BadRequestException);
    // 图片剥离在解析凭据之前，短路掉一整次解密
    expect(create).not.toHaveBeenCalled();
  });

  it('客户端绕过截断（>MAX_AI_SUMMARIZE_INPUT_CHARS）时服务端仍兜一层', async () => {
    const huge = '内容'.repeat(200_000); // 400_000 chars，明显超上限
    const { service, invoke } = createHarness();
    await service.summarize(VIEWER, makeInput({ contentMd: huge }));
    const sent = extractHumanContent(invoke);
    // HumanMessage 里含标题 + 前缀文案，只断言正文部分被夹回传输上限
    expect(sent.length).toBeLessThanOrEqual(MAX_AI_SUMMARIZE_INPUT_CHARS + 60);
  });
});

describe('AiWritingService.summarize：上下文截断按 contextWindow 动态', () => {
  it('32k 窗口的 qwen-max 只吃到 ~62k 字符（(32k - 1024) * 2）', async () => {
    const long = '中'.repeat(100_000); // 100k 字符 > 62k 预算
    const { service, invoke } = createHarness({ contextWindow: 32_000 });
    await service.summarize(VIEWER, makeInput({ contentMd: long }));
    const sent = extractHumanContent(invoke);
    // HumanMessage 里包含标题 + 前缀文案，只断言正文部分被压到预算内
    const budget = (32_000 - 1_024) * 2;
    expect(sent.length).toBeLessThanOrEqual(budget + 60);
    expect(sent.length).toBeGreaterThan(budget - 200);
  });

  it('128k 窗口下客户端传来的 128k 字符就是最终喂给模型的量', async () => {
    const exact = 'x'.repeat(MAX_AI_SUMMARIZE_INPUT_CHARS);
    const { service, invoke } = createHarness({ contextWindow: 128_000 });
    await service.summarize(VIEWER, makeInput({ contentMd: exact }));
    const sent = extractHumanContent(invoke);
    expect(sent.length).toBeGreaterThanOrEqual(MAX_AI_SUMMARIZE_INPUT_CHARS);
  });

  it('200k 窗口下也不会突破客户端传输上限', async () => {
    const exact = 'y'.repeat(MAX_AI_SUMMARIZE_INPUT_CHARS);
    const { service, invoke } = createHarness({ contextWindow: 200_000 });
    await service.summarize(VIEWER, makeInput({ contentMd: exact }));
    const sent = extractHumanContent(invoke);
    // 传输上限夹住，剩余预算留给大模型也没用
    expect(sent.length).toBeLessThanOrEqual(MAX_AI_SUMMARIZE_INPUT_CHARS + 60);
  });
});

describe('AiWritingService.summarize：图片剥离与度量', () => {
  it('base64 data URL 被换成 [图片: alt] 占位符，不占用正文预算', async () => {
    const base64 = 'A'.repeat(60_000);
    const content = [
      '开头段落讲清楚问题背景。'.repeat(4),
      `![封面图](data:image/png;base64,${base64})`,
      '结尾段落做小结。'.repeat(4),
    ].join('\n\n');
    const { service, invoke } = createHarness({ contextWindow: 32_000 });
    await service.summarize(VIEWER, makeInput({ contentMd: content }));
    const sent = extractHumanContent(invoke);
    expect(sent).toContain('[图片: 封面图]');
    expect(sent).not.toContain('data:image/png;base64');
    // base64 原文没被计进截断预算，两侧正文都在
    expect(sent).toContain('开头段落讲清楚问题背景。');
    expect(sent).toContain('结尾段落做小结。');
  });

  it('无 alt 的图片也换成裸 [图片] 占位', async () => {
    const content = DEFAULT_CONTENT + '\n![](https://example.test/x.png)';
    const { service, invoke } = createHarness();
    await service.summarize(VIEWER, makeInput({ contentMd: content }));
    const sent = extractHumanContent(invoke);
    expect(sent).toContain('[图片]');
    expect(sent).not.toContain('https://example.test/x.png');
  });
});

describe('AiWritingService.summarize：上游失败与凭据缺失', () => {
  it('未配模型时 ChatModelFactory 抛 503 → 原样透传（不去 catch 成 502）', async () => {
    const { service } = createHarness({
      createImpl: async () => {
        throw new ServiceUnavailableException({
          statusCode: 503,
          code: 'AGENT_MODEL_UNAVAILABLE',
          message: '请先在「设置 → AI 模型」里保存一个模型配置，并设为默认。',
        });
      },
    });
    await expect(service.summarize(VIEWER, makeInput())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('invoke 抛错（401 / 网络 / 超时）统一转 502，方便前端提示「换模型再试」', async () => {
    const { service } = createHarness({ invokeError: new Error('upstream 400') });
    await expect(service.summarize(VIEWER, makeInput())).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it('模型返回空字符串 → 502 而不是把空摘要给前端', async () => {
    const { service } = createHarness({ reply: '   ' });
    await expect(service.summarize(VIEWER, makeInput())).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });
});

describe('AiWritingService.summarize：输出归一化', () => {
  it('剥掉首尾中英文引号 + 「摘要：」前缀，段落合并为单行', async () => {
    const { service } = createHarness({
      reply: '摘要："这是\n一段带引号\n和多行的候选正文，需要被规范化成单行。"',
    });
    const dto = await service.summarize(VIEWER, makeInput());
    expect(dto.summary.startsWith('这是')).toBe(true);
    expect(dto.summary).not.toContain('"');
    expect(dto.summary).not.toContain('摘要');
    expect(dto.summary).not.toContain('\n');
  });

  it('超长输出被截到 MAX_AI_SUMMARY_OUTPUT_CHARS，不撑破 Textarea', async () => {
    const { service } = createHarness({ reply: '很'.repeat(1_000) });
    const dto = await service.summarize(VIEWER, makeInput());
    expect(dto.summary.length).toBe(MAX_AI_SUMMARY_OUTPUT_CHARS);
  });

  it('返回体带上使用的模型元信息，供前端展示「by xxx」', async () => {
    const { service } = createHarness();
    const dto = await service.summarize(VIEWER, makeInput());
    expect(dto.model).toEqual({ id: 'cfg-1', displayName: 'gpt-test', provider: 'openai' });
  });
});

/** 从被 mock 的 invoke 调用里抓出 HumanMessage 的文本内容 */
function extractHumanContent(invoke: ReturnType<typeof vi.fn>): string {
  const call = invoke.mock.calls[0];
  if (!call) throw new Error('invoke 未被调用');
  const messages = call[0] as Array<{ content?: unknown; getType?: () => string }>;
  const human = messages.find((m) => m.getType?.() === 'human') ?? messages[messages.length - 1];
  const content = (human as { content?: unknown })?.content;
  return typeof content === 'string' ? content : '';
}
