import { BadGatewayException, BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  CreateLlmModelConfigInputSchema,
  ErrorCode,
  UpdateLlmModelConfigInputSchema,
  type CreateLlmModelConfigInput,
  type LlmProvider,
  type LlmReasoningEffort,
  type UpdateLlmModelConfigInput,
  type Viewer,
} from '@maple/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZodType } from 'zod';
import { decryptSecret, encryptSecret } from '../../common/crypto/secret-box.js';
import { markProvidedFields } from '../../common/patch/provided-fields.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import { LlmModelConfigService } from './llm-model-config.service.js';

/**
 * 服务层回归（安全语义级）：LLM 模型配置是「用户级 + 带凭据」的敏感资源，
 * 一旦出现越权读取 / 明文外泄 / SSRF 口子，后果不可逆。
 *
 * 用内存假 Prisma（不依赖数据库与外部服务），读回值即真实写库值。
 * 覆盖四类验收项：
 * 1. 用户隔离：他人配置的 ID 一律 404；
 * 2. API Key 三态：未提供 = 保留 / null = 清除 / 新值 = 重新加密；
 * 3. SSRF 拦截：内网 / 链路本地地址被拒（可用环境变量放开）；
 * 4. 脱敏：DTO 结构上不存在 apiKey / apiKeyCipher，库里只落密文。
 */

const OWNER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-owner', username: 'owner' },
};

const OTHER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-other', username: 'other' },
};

const TEST_SECRET = 'test-llm-config-secret-0123456789abcdef';

/** 模拟真实链路：ZodValidationPipe 解析 + 记录请求体真实键集 */
function throughPipe<T>(schema: ZodType<T>, body: unknown): T {
  return markProvidedFields(schema.parse(body), body);
}

interface FakeRow {
  id: string;
  userId: string;
  provider: LlmProvider;
  baseUrl: string;
  apiKeyCipher: string | null;
  apiKeyHint: string | null;
  modelId: string;
  displayName: string;
  contextWindow: number;
  reasoningEffort: LlmReasoningEffort;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function makeRow(overrides: Partial<FakeRow> = {}): FakeRow {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: 'cfg-1',
    userId: OWNER.user!.id,
    // 默认用「不强制 API Key」的供应商，避免与「内置供应商缺 Key → 400」的守卫干扰其他用例
    provider: 'openai_compatible',
    baseUrl: 'https://api.example.com/v1',
    apiKeyCipher: 'v1:aaaa:bbbb:cccc',
    apiKeyHint: '1234',
    modelId: 'demo-model',
    displayName: '演示模型',
    contextWindow: 128_000,
    reasoningEffort: 'auto',
    isDefault: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** 按 select 投影，模拟 Prisma 的 select 行为 */
function project(row: FakeRow, select: Record<string, boolean> | undefined): Record<string, unknown> {
  if (!select) return { ...row };
  const out: Record<string, unknown> = {};
  for (const [key, enabled] of Object.entries(select)) {
    if (enabled) out[key] = row[key as keyof FakeRow];
  }
  return out;
}

function createHarness(rows: FakeRow[] = []) {
  const store: FakeRow[] = [...rows];
  let seq = 0;

  const llmModelConfig = {
    count: vi.fn(async (args: { where: { userId: string } }) => {
      return store.filter((row) => row.userId === args.where.userId).length;
    }),
    findMany: vi.fn(async (args: { where: { userId: string }; orderBy?: unknown; select?: Record<string, boolean> }) => {
      const matched = store.filter((row) => row.userId === args.where.userId);
      return matched.map((row) => project(row, args.select) as unknown as FakeRow);
    }),
    findFirst: vi.fn(async (args: { where: { id: string; userId: string }; select?: Record<string, boolean> }) => {
      const found = store.find((row) => row.id === args.where.id && row.userId === args.where.userId);
      return found ? (project(found, args.select) as unknown as FakeRow) : null;
    }),
    create: vi.fn(async (args: { data: Record<string, unknown>; select?: Record<string, boolean> }) => {
      seq += 1;
      const now = new Date();
      const row: FakeRow = {
        id: `cfg-new-${seq}`,
        userId: '',
        provider: 'deepseek',
        baseUrl: '',
        apiKeyCipher: null,
        apiKeyHint: null,
        modelId: '',
        displayName: '',
        contextWindow: 0,
        reasoningEffort: 'auto',
        isDefault: false,
        createdAt: now,
        updatedAt: now,
        ...(args.data as unknown as Partial<FakeRow>),
      };
      store.push(row);
      return project(row, args.select) as unknown as FakeRow;
    }),
    update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown>; select?: Record<string, boolean> }) => {
      const index = store.findIndex((row) => row.id === args.where.id);
      if (index < 0) throw new Error('假 Prisma：更新目标不存在');
      const current = store[index]!;
      const next: FakeRow = {
        ...current,
        ...(args.data as unknown as Partial<FakeRow>),
        updatedAt: new Date(current.updatedAt.getTime() + 1000),
      };
      store[index] = next;
      return project(next, args.select) as unknown as FakeRow;
    }),
    updateMany: vi.fn(
      async (args: {
        where: {
          userId: string;
          isDefault?: boolean;
          provider?: LlmProvider;
          baseUrl?: string;
          id?: { not: string };
        };
        data: Record<string, unknown>;
      }) => {
        let affected = 0;
        for (const row of store) {
          const where = args.where;
          if (row.userId !== where.userId) continue;
          if (where.isDefault !== undefined && row.isDefault !== where.isDefault) continue;
          if (where.provider !== undefined && row.provider !== where.provider) continue;
          if (where.baseUrl !== undefined && row.baseUrl !== where.baseUrl) continue;
          if (where.id?.not !== undefined && row.id === where.id.not) continue;
          Object.assign(row, args.data);
          affected += 1;
        }
        return { count: affected };
      },
    ),
    delete: vi.fn(async (args: { where: { id: string } }) => {
      const index = store.findIndex((row) => row.id === args.where.id);
      if (index < 0) throw new Error('假 Prisma：删除目标不存在');
      const [removed] = store.splice(index, 1);
      return removed!;
    }),
  };

  const prisma = {
    llmModelConfig,
    $transaction: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(prisma)),
  };

  const service = new LlmModelConfigService(prisma as unknown as PrismaService);

  return {
    service,
    store,
    llmModelConfig,
    /** 库里实际存的那一行 */
    row: (id: string) => store.find((item) => item.id === id),
  };
}

/** 捕获抛出的异常，供断言状态码与错误码 */
async function captureError(fn: () => Promise<unknown>): Promise<Error & { getStatus?: () => number; getResponse?: () => unknown }> {
  let caught: unknown;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  if (!caught) throw new Error('期望抛出异常，但调用成功返回');
  return caught as Error & { getStatus?: () => number; getResponse?: () => unknown };
}

const CREATE_BODY = {
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: 'sk-test-key-1234',
  models: [{ modelId: 'deepseek-chat', displayName: 'DeepSeek Chat', contextWindow: 128_000 }],
};

describe('LlmModelConfigService：用户隔离', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('list 只返回当前用户自己的配置', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-mine', userId: OWNER.user!.id }),
      makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id }),
    ]);

    const result = await harness.service.list(OWNER);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.id).toBe('cfg-mine');
    expect(harness.llmModelConfig.findMany.mock.calls[0]![0].where).toEqual({ userId: OWNER.user!.id });
  });

  it('更新他人配置返回 404（不泄露该 ID 是否存在）', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, { displayName: '改名' });

    const error = await captureError(() => harness.service.update('cfg-theirs', input, OWNER));

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getStatus?.()).toBe(404);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.NOT_FOUND);
    expect(harness.llmModelConfig.update).not.toHaveBeenCalled();
  });

  it('删除他人配置返回 404，且不触发 delete', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);

    const error = await captureError(() => harness.service.remove('cfg-theirs', OWNER));

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getStatus?.()).toBe(404);
    expect(harness.llmModelConfig.delete).not.toHaveBeenCalled();
    expect(harness.store).toHaveLength(1);
  });

  it('不存在的 ID 同样是 404', async () => {
    const harness = createHarness([]);

    const error = await captureError(() => harness.service.remove('cfg-missing', OWNER));

    expect(error).toBeInstanceOf(NotFoundException);
  });
});

describe('LlmModelConfigService：API Key 三态与脱敏', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('未提供 apiKey 时保留原密文，不写库', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1' })]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, { displayName: '新名字' });

    const dto = await harness.service.update('cfg-1', input, OWNER);

    const data = harness.llmModelConfig.update.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('apiKeyCipher');
    expect(data).not.toHaveProperty('apiKeyHint');
    expect(dto.displayName).toBe('新名字');
  });

  it('apiKey = null 表示显式清除', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-1', apiKeyCipher: 'v1:aaa:bbb:ccc', apiKeyHint: '1234' }),
    ]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, { apiKey: null });

    const dto = await harness.service.update('cfg-1', input, OWNER);

    const data = harness.llmModelConfig.update.mock.calls[0]![0].data;
    expect(data.apiKeyCipher).toBeNull();
    expect(data.apiKeyHint).toBeNull();
    expect(dto.hasApiKey).toBe(false);
    expect(dto.apiKeyHint).toBeNull();
  });

  it('apiKey = 新值时重新加密，库里不落明文', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1' })]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, { apiKey: 'sk-brand-new-9999' });

    const dto = await harness.service.update('cfg-1', input, OWNER);

    const data = harness.llmModelConfig.update.mock.calls[0]![0].data as { apiKeyCipher: string; apiKeyHint: string };
    expect(data.apiKeyCipher).not.toBe('sk-brand-new-9999');
    expect(data.apiKeyCipher).not.toContain('sk-brand-new-9999');
    expect(data.apiKeyCipher.startsWith('v1:')).toBe(true);
    expect(decryptSecret(data.apiKeyCipher, TEST_SECRET)).toBe('sk-brand-new-9999');
    expect(data.apiKeyHint).toBe('9999');
    expect(dto.hasApiKey).toBe(true);
  });

  it('DTO 结构上不存在 apiKey / apiKeyCipher', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1', apiKeyCipher: 'v1:aaa:bbb:ccc', apiKeyHint: '1234' })]);

    const list = await harness.service.list(OWNER);
    const dto = list.items[0]!;

    expect(dto).not.toHaveProperty('apiKey');
    expect(dto).not.toHaveProperty('apiKeyCipher');
    expect(dto.hasApiKey).toBe(true);
    expect(dto.apiKeyHint).toBe('1234');
  });

  it('创建时同样只落密文，DTO 只暴露 hasApiKey 与末四位', async () => {
    const harness = createHarness([]);
    const input = throughPipe(CreateLlmModelConfigInputSchema, CREATE_BODY);

    const result = await harness.service.create(input, OWNER);
    const dto = result.items[0]!;

    const stored = harness.row('cfg-new-1')!;
    expect(stored.apiKeyCipher).not.toContain('sk-test-key-1234');
    expect(decryptSecret(stored.apiKeyCipher!, TEST_SECRET)).toBe('sk-test-key-1234');
    expect(dto).not.toHaveProperty('apiKey');
    expect(dto).not.toHaveProperty('apiKeyCipher');
    expect(dto.hasApiKey).toBe(true);
    expect(dto.apiKeyHint).toBe('1234');
  });

  it('空串 API Key 在契约层被拒绝（避免与「清除」混淆）', () => {
    expect(() => throughPipe(UpdateLlmModelConfigInputSchema, { apiKey: '' })).toThrow();
  });

  it('服务端未配置加密密钥时保存 Key 返回 503', async () => {
    delete process.env.LLM_CONFIG_SECRET;
    const harness = createHarness([]);
    const input = throughPipe(CreateLlmModelConfigInputSchema, CREATE_BODY);

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.getStatus?.()).toBe(503);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_SECRET_UNAVAILABLE);
  });
});

describe('LlmModelConfigService：SSRF 拦截', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it.each([
    ['http://169.254.169.254/latest/meta-data', '云元数据地址'],
    ['http://127.0.0.1:11434/v1', '本机回环'],
    ['http://10.0.0.5:8000/v1', '内网 10.x'],
    ['http://192.168.1.10:8000/v1', '内网 192.168.x'],
    ['http://172.16.0.9:8000/v1', '内网 172.16.x'],
    ['http://localhost:1234/v1', 'localhost'],
  ])('拒绝指向内网的地址 %s（%s）', async (baseUrl) => {
    const harness = createHarness([]);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      ...CREATE_BODY,
      provider: 'openai_compatible',
      baseUrl,
      apiKey: undefined,
    });

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('LLM_ALLOW_PRIVATE_BASE_URL=true 时允许自建本地端点', async () => {
    process.env.LLM_ALLOW_PRIVATE_BASE_URL = 'true';
    const harness = createHarness([]);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      ...CREATE_BODY,
      provider: 'openai_compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: undefined,
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items[0]!.baseUrl).toBe('http://127.0.0.1:11434/v1');
  });

  it('更新时改地址同样受拦截', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1' })]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, { baseUrl: 'http://169.254.169.254/v1' });

    const error = await captureError(() => harness.service.update('cfg-1', input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(harness.llmModelConfig.update).not.toHaveBeenCalled();
  });
});

describe('LlmModelConfigService：数量上限与供应商约束', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('同一供应商超过模型上限返回 409，且一行都不写', async () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      makeRow({ id: `cfg-${index}`, modelId: `model-${index}` }),
    );
    const harness = createHarness(rows);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      provider: 'openai_compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test-key-1234',
      models: [{ modelId: 'model-11', displayName: 'model-11', contextWindow: 128_000 }],
    });

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getStatus?.()).toBe(409);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.CONFLICT);
    expect(harness.llmModelConfig.create).not.toHaveBeenCalled();
  });

  it('不同供应商的名额互不占用', async () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      makeRow({ id: `cfg-${index}`, provider: 'deepseek', modelId: `model-${index}` }),
    );
    const harness = createHarness(rows);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      provider: 'openai_compatible',
      baseUrl: 'https://api.example.com/v1',
      models: [{ modelId: 'model-x', displayName: 'model-x', contextWindow: 128_000 }],
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items).toHaveLength(1);
  });

  it('同一供应商下允许同名模型（用另一个 Key 建的）', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1', modelId: 'demo-model' })]);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      provider: 'openai_compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-another-key-5678',
      models: [{ modelId: 'demo-model', displayName: 'demo-model', contextWindow: 128_000 }],
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.apiKeyHint).toBe('5678');
  });

  it('内置供应商缺 API Key 返回 400', async () => {
    const harness = createHarness([]);
    // 绕过契约层，直接构造服务入参，验证服务层自身也有守卫
    const input: CreateLlmModelConfigInput = {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      models: [
        {
          modelId: 'deepseek-chat',
          displayName: 'DeepSeek Chat',
          contextWindow: 128_000,
          reasoningEffort: 'auto',
        },
      ],
      isDefault: false,
    };

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
  });

  it('切换到需要 Key 的供应商时若原本没有 Key 则 400', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1', provider: 'openai_compatible', apiKeyCipher: null })]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, { provider: 'minimax' });

    const error = await captureError(() => harness.service.update('cfg-1', input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(harness.llmModelConfig.update).not.toHaveBeenCalled();
  });

  it('换到名额已满的供应商返回 409，且不改这一行', async () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      makeRow({ id: `cfg-${index}`, provider: 'deepseek', modelId: `model-${index}` }),
    );
    const harness = createHarness([
      ...rows,
      makeRow({
        id: 'cfg-move',
        provider: 'openai_compatible',
        apiKeyCipher: encryptSecret('sk-move-1234', TEST_SECRET),
      }),
    ]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, { provider: 'deepseek' });

    const error = await captureError(() => harness.service.update('cfg-move', input, OWNER));

    expect(error).toBeInstanceOf(ConflictException);
    expect(harness.llmModelConfig.update).not.toHaveBeenCalled();
  });

  it('设为默认时会先清掉该用户此前的默认项', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-old', isDefault: true }),
      makeRow({ id: 'cfg-new', isDefault: false }),
    ]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, { isDefault: true });

    await harness.service.update('cfg-new', input, OWNER);

    expect(harness.llmModelConfig.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: OWNER.user!.id, isDefault: true } }),
    );
    expect(harness.row('cfg-old')!.isDefault).toBe(false);
    expect(harness.row('cfg-new')!.isDefault).toBe(true);
  });
});

/**
 * 模型列表代理：这是唯一一处「服务端拿用户凭据去请求用户给的地址」的入口，
 * 所以每个用例都要同时验证「发了什么请求」与「什么情况下干脆不发」。
 */
describe('LlmModelConfigService：拉取模型列表', () => {
  const fetchMock = vi.fn();
  const PUBLIC_BASE_URL = 'https://api.example.com/v1';

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function lastRequestInit(): RequestInit {
    return fetchMock.mock.calls.at(-1)![1] as RequestInit;
  }

  function authHeader(): string | undefined {
    return (lastRequestInit().headers as Record<string, string>).Authorization;
  }

  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('归一化 OpenAI 规范的列表：缺失字段一律 null，无 id 的条目丢弃', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(
      jsonResponse({
        object: 'list',
        data: [
          {
            id: 'deepseek-chat',
            owned_by: 'deepseek',
            context_window: 131072,
            max_output_tokens: 8192,
            effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' },
          },
          { id: 'plain-model' },
          { owned_by: 'no-id-at-all' },
          'not-an-object',
        ],
      }),
    );

    const result = await harness.service.probeModels(
      { baseUrl: `${PUBLIC_BASE_URL}/`, apiKey: 'sk-probe-1234' },
      OWNER,
    );

    expect(result.items).toEqual([
      {
        id: 'deepseek-chat',
        name: null,
        ownedBy: 'deepseek',
        contextWindow: 131072,
        maxOutputTokens: 8192,
        supportedEfforts: ['low', 'high', 'max'],
        defaultEffort: 'high',
      },
      {
        id: 'plain-model',
        name: null,
        ownedBy: null,
        contextWindow: null,
        maxOutputTokens: null,
        supportedEfforts: null,
        defaultEffort: null,
      },
    ]);
    // 尾部斜杠被归一化，只请求基地址 + /models
    expect(fetchMock.mock.calls[0]![0]).toBe(`${PUBLIC_BASE_URL}/models`);
    expect(authHeader()).toBe('Bearer sk-probe-1234');
    // 禁止跟随重定向，否则 301 可以把请求带到内网绕过 SSRF 校验
    expect(lastRequestInit().redirect).toBe('error');
  });

  it('auto / none 是我们的控制位，不会被当成官方档位带回来', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: [
          {
            id: 'm1',
            effort: { supported_levels: ['auto', 'none', 'low'], default_level: 'none' },
          },
        ],
      }),
    );

    const result = await harness.service.probeModels(
      { baseUrl: PUBLIC_BASE_URL, apiKey: 'sk-probe-1234' },
      OWNER,
    );

    expect(result.items[0]!.supportedEfforts).toEqual(['low']);
    expect(result.items[0]!.defaultEffort).toBeNull();
  });

  it('兼容顶层 supported_efforts / default_effort 的写法', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: [{ id: 'm1', supported_efforts: ['medium', 'unknown-level'], default_effort: 'medium' }],
      }),
    );

    const result = await harness.service.probeModels(
      { baseUrl: PUBLIC_BASE_URL, apiKey: 'sk-probe-1234' },
      OWNER,
    );

    expect(result.items[0]!.supportedEfforts).toEqual(['medium']);
    expect(result.items[0]!.defaultEffort).toBe('medium');
  });

  it('兼容直接返回数组（无 data 包裹）的上游', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(jsonResponse([{ id: 'm1' }]));

    const result = await harness.service.probeModels(
      { baseUrl: PUBLIC_BASE_URL, apiKey: 'sk-probe-1234' },
      OWNER,
    );

    expect(result.items.map((item) => item.id)).toEqual(['m1']);
  });

  it('内网地址直接 400，且不发出任何请求', async () => {
    const harness = createHarness([]);

    const error = await captureError(() =>
      harness.service.probeModels(
        { baseUrl: 'http://169.254.169.254', apiKey: 'sk-probe-1234' },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('既没填 Key 也没有可用密文时 400，不发请求', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1', apiKeyCipher: null })]);

    const error = await captureError(() =>
      harness.service.probeModels({ baseUrl: PUBLIC_BASE_URL }, OWNER),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('configId 指向他人配置时 404，不发请求', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);

    const error = await captureError(() =>
      harness.service.probeModels({ baseUrl: PUBLIC_BASE_URL, configId: 'cfg-theirs' }, OWNER),
    );

    expect(error).toBeInstanceOf(NotFoundException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('未重填 Key 时回退解密已保存的密文', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-1', apiKeyCipher: encryptSecret('sk-saved-9999', TEST_SECRET) }),
    ]);
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ id: 'm1' }] }));

    await harness.service.probeModels({ baseUrl: PUBLIC_BASE_URL, configId: 'cfg-1' }, OWNER);

    expect(authHeader()).toBe('Bearer sk-saved-9999');
  });

  it('表单里新填的 Key 优先于已保存的密文', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-1', apiKeyCipher: encryptSecret('sk-saved-9999', TEST_SECRET) }),
    ]);
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ id: 'm1' }] }));

    await harness.service.probeModels(
      { baseUrl: PUBLIC_BASE_URL, configId: 'cfg-1', apiKey: 'sk-fresh-0000' },
      OWNER,
    );

    expect(authHeader()).toBe('Bearer sk-fresh-0000');
  });

  it('已保存的密文无法解密时 503，不发请求', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1', apiKeyCipher: 'v1:aaaa:bbbb:cccc' })]);

    const error = await captureError(() =>
      harness.service.probeModels({ baseUrl: PUBLIC_BASE_URL, configId: 'cfg-1' }, OWNER),
    );

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_SECRET_UNAVAILABLE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('上游返回非 2xx 时转 502 LLM_UPSTREAM_ERROR', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(new Response('unauthorized', { status: 401 }));

    const error = await captureError(() =>
      harness.service.probeModels({ baseUrl: PUBLIC_BASE_URL, apiKey: 'sk-probe-1234' }, OWNER),
    );

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error.getStatus?.()).toBe(502);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_UPSTREAM_ERROR);
  });

  it('上游返回的不是 JSON 时转 502', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(new Response('<html>login</html>', { status: 200 }));

    const error = await captureError(() =>
      harness.service.probeModels({ baseUrl: PUBLIC_BASE_URL, apiKey: 'sk-probe-1234' }, OWNER),
    );

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_UPSTREAM_ERROR);
  });

  it('上游返回 JSON 但不是列表时转 502', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(jsonResponse({ object: 'list' }));

    const error = await captureError(() =>
      harness.service.probeModels({ baseUrl: PUBLIC_BASE_URL, apiKey: 'sk-probe-1234' }, OWNER),
    );

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_UPSTREAM_ERROR);
  });

  it('网络不可达 / 超时时转 502，而不是 500', async () => {
    const harness = createHarness([]);
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));

    const error = await captureError(() =>
      harness.service.probeModels({ baseUrl: PUBLIC_BASE_URL, apiKey: 'sk-probe-1234' }, OWNER),
    );

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error.getStatus?.()).toBe(502);
  });
});

/**
 * 一次新增可以带多个模型：共享同一份供应商 + 地址 + Key，在同一个事务里落库。
 * 同一供应商可以分多次新增（每次用另一个 Key），所以不做同名去重。
 */
describe('LlmModelConfigService：批量新增', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  function deepseekRow(overrides: Partial<FakeRow> = {}): FakeRow {
    return makeRow({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKeyCipher: encryptSecret('sk-saved-1234', TEST_SECRET),
      apiKeyHint: '1234',
      ...overrides,
    });
  }

  it('一次提交新增多个模型，各自的参数互不串位', async () => {
    const harness = createHarness([]);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-batch-9999',
      models: [
        {
          modelId: 'deepseek-chat',
          displayName: 'deepseek-chat',
          contextWindow: 128_000,
          reasoningEffort: 'low',
        },
        {
          modelId: 'deepseek-reasoner',
          displayName: 'deepseek-reasoner',
          contextWindow: 65_536,
          reasoningEffort: 'high',
        },
      ],
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items.map((item) => item.modelId)).toEqual(['deepseek-chat', 'deepseek-reasoner']);
    expect(result.items.map((item) => item.contextWindow)).toEqual([128_000, 65_536]);
    expect(result.items.map((item) => item.reasoningEffort)).toEqual(['low', 'high']);
    // 同一份 Key 只加密一次，多行共用同一份密文，库里不落明文
    const ciphers = new Set(harness.store.map((row) => row.apiKeyCipher));
    expect(ciphers.size).toBe(1);
    expect(decryptSecret([...ciphers][0]!, TEST_SECRET)).toBe('sk-batch-9999');
  });

  it('isDefault 只落在本次的第一个模型上，并清掉旧默认', async () => {
    const harness = createHarness([deepseekRow({ id: 'cfg-old', modelId: 'old', isDefault: true })]);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-batch-9999',
      isDefault: true,
      models: [
        { modelId: 'm1', displayName: 'm1', contextWindow: 128_000 },
        { modelId: 'm2', displayName: 'm2', contextWindow: 128_000 },
      ],
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items.map((item) => item.isDefault)).toEqual([true, false]);
    expect(harness.row('cfg-old')!.isDefault).toBe(false);
  });

  it('同一供应商再新增一批（另一个 Key）时互不影响', async () => {
    const harness = createHarness([deepseekRow({ id: 'cfg-1', modelId: 'deepseek-chat' })]);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-second-5678',
      models: [{ modelId: 'deepseek-chat', displayName: 'deepseek-chat', contextWindow: 128_000 }],
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items[0]!.apiKeyHint).toBe('5678');
    expect(harness.row('cfg-1')!.apiKeyHint).toBe('1234');
  });

  it('批量后超出供应商上限返回 409，且一行都不写', async () => {
    const rows = Array.from({ length: 9 }, (_, index) =>
      deepseekRow({ id: `cfg-${index}`, modelId: `model-${index}` }),
    );
    const harness = createHarness(rows);
    const input = throughPipe(CreateLlmModelConfigInputSchema, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-batch-9999',
      models: [
        { modelId: 'm10', displayName: 'm10', contextWindow: 128_000 },
        { modelId: 'm11', displayName: 'm11', contextWindow: 128_000 },
      ],
    });

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(ConflictException);
    expect(harness.llmModelConfig.create).not.toHaveBeenCalled();
    expect(harness.store).toHaveLength(9);
  });

  it('同一批里重复选择同一个模型在契约层就被拒绝', () => {
    expect(() =>
      throughPipe(CreateLlmModelConfigInputSchema, {
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        apiKey: 'sk-batch-9999',
        models: [
          { modelId: 'deepseek-chat', displayName: 'a', contextWindow: 128_000 },
          { modelId: 'deepseek-chat', displayName: 'b', contextWindow: 128_000 },
        ],
      }),
    ).toThrow();
  });

  it('一个模型都不选在契约层就被拒绝', () => {
    expect(() =>
      throughPipe(CreateLlmModelConfigInputSchema, {
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        apiKey: 'sk-batch-9999',
        models: [],
      }),
    ).toThrow();
  });

  it('改了地址或 Key 不会波及同供应商下的其他模型', async () => {
    const harness = createHarness([
      deepseekRow({ id: 'cfg-1', modelId: 'm1' }),
      deepseekRow({ id: 'cfg-2', modelId: 'm2' }),
    ]);
    const input = throughPipe(UpdateLlmModelConfigInputSchema, {
      baseUrl: 'https://api.deepseek.com/v2',
      apiKey: 'sk-new-key-9999',
    });

    await harness.service.update('cfg-1', input, OWNER);

    expect(harness.row('cfg-1')!.baseUrl).toBe('https://api.deepseek.com/v2');
    expect(harness.row('cfg-2')!.baseUrl).toBe('https://api.deepseek.com');
    expect(harness.row('cfg-2')!.apiKeyHint).toBe('1234');
  });
});

/**
 * 模型测试：这是服务端第二次「拿用户凭据去请求用户给的地址」，
 * 与拉取模型列表的区别在于它真的发一次对话——必须同时验证「发了什么」与「什么情况下不发」。
 */
describe('LlmModelConfigService：测试模型', () => {
  const fetchMock = vi.fn();
  const PUBLIC_BASE_URL = 'https://api.example.com/v1';

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function lastRequestInit(): RequestInit {
    return fetchMock.mock.calls.at(-1)![1] as RequestInit;
  }

  function requestBody(): Record<string, unknown> {
    return JSON.parse(String(lastRequestInit().body)) as Record<string, unknown>;
  }

  function authHeader(): string | undefined {
    return (lastRequestInit().headers as Record<string, string>).Authorization;
  }

  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('成功时返回耗时、回复摘要与 token 用量', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(
      jsonResponse({
        model: 'demo-model',
        choices: [{ message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
      }),
    );

    const result = await harness.service.testModel(
      {
        provider: 'openai_compatible',
        baseUrl: PUBLIC_BASE_URL,
        modelId: 'demo-model',
        apiKey: 'sk-test-1234',
      },
      OWNER,
    );

    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.content).toBe('pong');
    expect(result.finishReason).toBe('stop');
    expect(result.usage).toEqual({ promptTokens: 8, completionTokens: 2, totalTokens: 10 });
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.example.com/v1/chat/completions');
    expect(lastRequestInit().method).toBe('POST');
    expect(lastRequestInit().redirect).toBe('error');
    expect(authHeader()).toBe('Bearer sk-test-1234');
    expect(requestBody()).toMatchObject({ model: 'demo-model', max_tokens: 16, stream: false });
  });

  it('上游 401 时以 ok=false 返回摘要，而不是抛 502', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: 'Authentication Fails' } }, 401));

    const result = await harness.service.testModel(
      {
        provider: 'openai_compatible',
        baseUrl: PUBLIC_BASE_URL,
        modelId: 'demo-model',
        apiKey: 'sk-bad',
      },
      OWNER,
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
    expect(result.message).toContain('Authentication Fails');
    expect(result.content).toBeNull();
  });

  it('上游返回的不是 JSON 时 ok=false', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(new Response('<html>gateway</html>', { status: 200 }));

    const result = await harness.service.testModel(
      {
        provider: 'openai_compatible',
        baseUrl: PUBLIC_BASE_URL,
        modelId: 'demo-model',
        apiKey: 'sk-test-1234',
      },
      OWNER,
    );

    expect(result.ok).toBe(false);
    expect(result.message).toContain('不是 JSON');
  });

  it('网络不可达时 ok=false 且 status 为 null', async () => {
    const harness = createHarness([]);
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await harness.service.testModel(
      {
        provider: 'openai_compatible',
        baseUrl: PUBLIC_BASE_URL,
        modelId: 'demo-model',
        apiKey: 'sk-test-1234',
      },
      OWNER,
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBeNull();
    expect(result.message).toContain('无法连接');
  });

  it('内网地址直接 400，且不发出任何请求', async () => {
    const harness = createHarness([]);

    const error = await captureError(() =>
      harness.service.testModel(
        {
          provider: 'openai_compatible',
          baseUrl: 'http://127.0.0.1:11434/v1',
          modelId: 'demo-model',
          apiKey: 'sk-test-1234',
        },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('内置供应商缺 Key 时 400，不发请求', async () => {
    const harness = createHarness([]);

    const error = await captureError(() =>
      harness.service.testModel(
        { provider: 'deepseek', baseUrl: 'https://api.deepseek.com', modelId: 'deepseek-chat' },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('无 Key 的自建端点不带 Authorization 头', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(
      jsonResponse({ choices: [{ message: { content: 'pong' } }] }),
    );

    const result = await harness.service.testModel(
      {
        provider: 'openai_compatible',
        baseUrl: PUBLIC_BASE_URL,
        modelId: 'demo-model',
      },
      OWNER,
    );

    expect(result.ok).toBe(true);
    expect(authHeader()).toBeUndefined();
  });

  it('未重填 Key 时回退解密已保存的密文', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-1', apiKeyCipher: encryptSecret('sk-saved-1234') }),
    ]);
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'pong' } }] }));

    await harness.service.testModel(
      {
        provider: 'openai_compatible',
        baseUrl: PUBLIC_BASE_URL,
        modelId: 'demo-model',
        configId: 'cfg-1',
      },
      OWNER,
    );

    expect(authHeader()).toBe('Bearer sk-saved-1234');
  });

  it('configId 指向他人配置时 404，不发请求', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1', userId: OTHER.user!.id })]);

    const error = await captureError(() =>
      harness.service.testModel(
        {
          provider: 'openai_compatible',
          baseUrl: PUBLIC_BASE_URL,
          modelId: 'demo-model',
          configId: 'cfg-1',
        },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(NotFoundException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('只在该模型官方支持时下发 reasoning_effort', async () => {
    const harness = createHarness([]);
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'pong' } }] }));

    const sent = await harness.service.testModel(
      {
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        modelId: 'deepseek-chat',
        reasoningEffort: 'high',
        apiKey: 'sk-test-1234',
      },
      OWNER,
    );

    expect(requestBody().reasoning_effort).toBe('high');
    expect(sent.sentReasoningEffort).toBe('high');

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'pong' } }] }));

    const skipped = await harness.service.testModel(
      {
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        modelId: 'deepseek-chat',
        reasoningEffort: 'none',
        apiKey: 'sk-test-1234',
      },
      OWNER,
    );

    expect(requestBody()).not.toHaveProperty('reasoning_effort');
    expect(skipped.sentReasoningEffort).toBeNull();
  });
});
