import {
  BadGatewayException,
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_AI_METADATA_TAGS,
  type AiMetadataInput,
  type Viewer,
} from '@maple/shared';
import type { ChatModelFactory, ChatModelHandle } from '../llm/chat-model.factory.js';
import { AiWritingService } from './ai-writing.service.js';

/**
 * 编辑器 AI 别名 / 标签端点的服务层单测。
 *
 * 钉住四件事：
 * - 鉴权与空标题的前置校验不打到模型；
 * - 模型输出必须能被解析成 JSON（带围栏、带解说、尾逗号都要能救回来）；
 * - slug 必须落在 SlugSchema 的字符集内（中文标题也能转成拼音 slug）；
 * - 标签去重、限长、限量，空标签不进结果。
 */

const VIEWER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-1', username: 'admin' },
};

const ANON_VIEWER: Viewer = { authenticated: false, canEdit: false };

const DEFAULT_CONTENT = '这是一篇讲 NestJS 依赖注入与模块边界的技术笔记，从控制器讲到服务层拆分。';

function makeInput(overrides: Partial<AiMetadataInput> = {}): AiMetadataInput {
  return {
    title: 'NestJS 依赖注入笔记',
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
  createImpl?: () => Promise<ChatModelHandle>;
  reply?: string;
  invokeError?: unknown;
} = {}): Harness {
  const reply = options.reply ?? '{"slug": "nestjs-di-notes", "tags": ["NestJS", "依赖注入"]}';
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
  const create = vi.fn(options.createImpl ?? (async () => handle));
  const factory = { create } as unknown as ChatModelFactory;
  return { service: new AiWritingService(factory), invoke, create };
}

describe('AiWritingService.suggestMetadata：鉴权与前置校验', () => {
  it('未登录一律 401，不去解析凭据', async () => {
    const { service, create } = createHarness();
    await expect(service.suggestMetadata(ANON_VIEWER, makeInput())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('标题为空 → 400，且不调模型', async () => {
    const { service, create } = createHarness();
    await expect(
      service.suggestMetadata(VIEWER, makeInput({ title: '   ' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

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
    await expect(service.suggestMetadata(VIEWER, makeInput())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('invoke 抛错（401 / 网络 / 超时）统一转 502', async () => {
    const { service } = createHarness({ invokeError: new Error('upstream 400') });
    await expect(service.suggestMetadata(VIEWER, makeInput())).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });
});

describe('AiWritingService.suggestMetadata：JSON 解析容错', () => {
  it('带 ```json 围栏的输出也能解析', async () => {
    const { service } = createHarness({
      reply: '```json\n{"slug": "nestjs-di-notes", "tags": ["NestJS"]}\n```',
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput());
    expect(dto.slug).toBe('nestjs-di-notes');
    expect(dto.tags).toEqual(['NestJS']);
  });

  it('前后带解说文字时只取花括号切片', async () => {
    const { service } = createHarness({
      reply: '好的，这是结果：\n{"slug": "nestjs-di-notes", "tags": ["NestJS"]}\n希望有帮助！',
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput());
    expect(dto.slug).toBe('nestjs-di-notes');
  });

  it('尾逗号被修复后仍能解析', async () => {
    const { service } = createHarness({
      reply: '{"slug": "nestjs-di-notes", "tags": ["NestJS",],}',
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput());
    expect(dto.slug).toBe('nestjs-di-notes');
    expect(dto.tags).toEqual(['NestJS']);
  });

  it('完全不是 JSON → 502，不把空结果丢给前端', async () => {
    const { service } = createHarness({ reply: '我想不出来' });
    await expect(service.suggestMetadata(VIEWER, makeInput())).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it('模型没给标签 → 502（宁可失败也不要回空标签数组）', async () => {
    const { service } = createHarness({ reply: '{"slug": "nestjs-di-notes"}' });
    await expect(service.suggestMetadata(VIEWER, makeInput())).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });
});

describe('AiWritingService.suggestMetadata：slug 归一化', () => {
  it('模型给的 slug 原样返回（已符合小写连字符规范）', async () => {
    const { service } = createHarness();
    const dto = await service.suggestMetadata(VIEWER, makeInput());
    expect(dto.slug).toBe('nestjs-di-notes');
    expect(dto.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it('模型给了带空格与大写的 slug → 被压成合法形态', async () => {
    const { service } = createHarness({
      reply: '{"slug": "NestJS DI Notes!", "tags": ["NestJS"]}',
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput());
    expect(dto.slug).toBe('nestjs-di-notes');
  });

  it('模型没给 slug → 回退到标题派生', async () => {
    const { service } = createHarness({
      reply: '{"tags": ["NestJS"]}',
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput({ title: 'Hello World' }));
    expect(dto.slug).toBe('hello-world');
  });

  it('中文标题派生出的 slug 是拼音，不含非法字符', async () => {
    const { service } = createHarness({
      reply: '{"tags": ["NestJS"]}',
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput({ title: '中文标题测试' }));
    expect(dto.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(dto.slug.length).toBeGreaterThan(0);
  });
});

describe('AiWritingService.suggestMetadata：标签归一化', () => {
  it('去重（大小写不敏感）后返回', async () => {
    const { service } = createHarness({
      reply: '{"slug": "a-b", "tags": ["NestJS", "nestjs", " 依赖注入 "]}',
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput());
    expect(dto.tags).toEqual(['NestJS', '依赖注入']);
  });

  it('空标签被丢弃', async () => {
    const { service } = createHarness({
      reply: '{"slug": "a-b", "tags": ["NestJS", "", "   "]}',
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput());
    expect(dto.tags).toEqual(['NestJS']);
  });

  it('标签数量封顶', async () => {
    const many = Array.from({ length: 12 }, (_, index) => `"标签${index}"`).join(', ');
    const { service } = createHarness({
      reply: `{"slug": "a-b", "tags": [${many}]}`,
    });
    const dto = await service.suggestMetadata(VIEWER, makeInput());
    expect(dto.tags).toHaveLength(MAX_AI_METADATA_TAGS);
  });
});

describe('AiWritingService.suggestMetadata：提示词组装', () => {
  it('已有标签会被带进提示词，供模型优先复用', async () => {
    const { service, invoke } = createHarness();
    await service.suggestMetadata(
      VIEWER,
      makeInput({ existingTags: ['随笔', '踩坑'] }),
    );
    const sent = extractHumanContent(invoke);
    expect(sent).toContain('随笔');
    expect(sent).toContain('踩坑');
  });

  it('正文为空时提示模型只依据标题判断', async () => {
    const { service, invoke } = createHarness();
    await service.suggestMetadata(VIEWER, makeInput({ contentMd: '  ' }));
    const sent = extractHumanContent(invoke);
    expect(sent).toContain('正文为空');
  });

  it('返回体带上使用的模型元信息，供前端展示「by xxx」', async () => {
    const { service } = createHarness();
    const dto = await service.suggestMetadata(VIEWER, makeInput());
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
