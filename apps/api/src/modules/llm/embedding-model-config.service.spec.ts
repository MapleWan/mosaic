import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CreateEmbeddingModelConfigInputSchema,
  ErrorCode,
  UpdateEmbeddingModelConfigInputSchema,
  type EmbeddingProvider,
  type Viewer,
} from '@maple/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZodType } from 'zod';
import { decryptSecret, encryptSecret } from '../../common/crypto/secret-box.js';
import { markProvidedFields } from '../../common/patch/provided-fields.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import { EmbeddingModelConfigService } from './embedding-model-config.service.js';

/**
 * 服务层回归（安全语义级）：embedding 模型配置与 LLM 配置同属「用户级 + 带凭据」的敏感资源，
 * 越权读取 / 明文外泄 / SSRF 口子一旦出现，后果不可逆。
 *
 * 用内存假 Prisma（不依赖数据库与外部服务），读回值即真实写库值；
 * 上游调用用 stub 掉的全局 fetch 断言请求形态与响应解析。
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
  provider: EmbeddingProvider;
  baseUrl: string;
  apiKeyCipher: string | null;
  apiKeyHint: string | null;
  modelId: string;
  displayName: string;
  dimensions: number;
  maxInputTokens: number;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function makeRow(overrides: Partial<FakeRow> = {}): FakeRow {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: 'cfg-1',
    userId: OWNER.user!.id,
    provider: 'qianwen',
    baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
    apiKeyCipher: 'v1:aaaa:bbbb:cccc',
    apiKeyHint: '1234',
    modelId: 'demo-embedding',
    displayName: '演示向量模型',
    dimensions: 1024,
    maxInputTokens: 8192,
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

  const embeddingModelConfig = {
    findMany: vi.fn(
      async (args: { where: { userId: string }; orderBy?: unknown; select?: Record<string, boolean> }) => {
        const matched = store.filter((row) => row.userId === args.where.userId);
        return matched.map((row) => project(row, args.select) as unknown as FakeRow);
      },
    ),
    findFirst: vi.fn(
      async (args: { where: { id: string; userId: string }; select?: Record<string, boolean> }) => {
        const found = store.find((row) => row.id === args.where.id && row.userId === args.where.userId);
        return found ? (project(found, args.select) as unknown as FakeRow) : null;
      },
    ),
    create: vi.fn(async (args: { data: Record<string, unknown>; select?: Record<string, boolean> }) => {
      seq += 1;
      const now = new Date();
      const row: FakeRow = {
        id: `cfg-new-${seq}`,
        userId: '',
        provider: 'qianwen',
        baseUrl: '',
        apiKeyCipher: null,
        apiKeyHint: null,
        modelId: '',
        displayName: '',
        dimensions: 0,
        maxInputTokens: 0,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
        ...(args.data as unknown as Partial<FakeRow>),
      };
      store.push(row);
      return project(row, args.select) as unknown as FakeRow;
    }),
    update: vi.fn(
      async (args: { where: { id: string }; data: Record<string, unknown>; select?: Record<string, boolean> }) => {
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
      },
    ),
    updateMany: vi.fn(
      async (args: {
        where: { userId: string; isDefault?: boolean; provider?: EmbeddingProvider };
        data: Record<string, unknown>;
      }) => {
        let affected = 0;
        for (const row of store) {
          const where = args.where;
          if (row.userId !== where.userId) continue;
          if (where.isDefault !== undefined && row.isDefault !== where.isDefault) continue;
          if (where.provider !== undefined && row.provider !== where.provider) continue;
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
    embeddingModelConfig,
    $transaction: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(prisma)),
  };

  const service = new EmbeddingModelConfigService(prisma as unknown as PrismaService);

  return {
    service,
    store,
    embeddingModelConfig,
    /** 库里实际存的那一行 */
    row: (id: string) => store.find((item) => item.id === id),
  };
}

/** 捕获抛出的异常，供断言状态码与错误码 */
async function captureError(
  fn: () => Promise<unknown>,
): Promise<Error & { getStatus?: () => number; getResponse?: () => unknown }> {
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
  provider: 'qianwen',
  baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
  apiKey: 'sk-test-key-1234',
  models: [
    {
      modelId: 'text-embedding-v3',
      displayName: 'Text Embedding v3',
      dimensions: 1024,
      maxInputTokens: 8192,
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('EmbeddingModelConfigService：用户隔离', () => {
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
    expect(harness.embeddingModelConfig.findMany.mock.calls[0]![0].where).toEqual({
      userId: OWNER.user!.id,
    });
  });

  it('更新他人配置返回 404（不泄露该 ID 是否存在）', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);
    const input = throughPipe(UpdateEmbeddingModelConfigInputSchema, { displayName: '改名' });

    const error = await captureError(() => harness.service.update('cfg-theirs', input, OWNER));

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getStatus?.()).toBe(404);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.NOT_FOUND);
    expect(harness.embeddingModelConfig.update).not.toHaveBeenCalled();
  });

  it('删除他人配置返回 404，且不触发 delete', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);

    const error = await captureError(() => harness.service.remove('cfg-theirs', OWNER));

    expect(error).toBeInstanceOf(NotFoundException);
    expect(harness.embeddingModelConfig.delete).not.toHaveBeenCalled();
    expect(harness.store).toHaveLength(1);
  });

  it('configId 指向他人配置时测试同样 404', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);

    const error = await captureError(() =>
      harness.service.testModel(
        {
          provider: 'qianwen',
          baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
          modelId: 'demo-embedding',
          configId: 'cfg-theirs',
        },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(NotFoundException);
  });
});

describe('EmbeddingModelConfigService：API Key 三态与脱敏', () => {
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
    const input = throughPipe(UpdateEmbeddingModelConfigInputSchema, { dimensions: 1536 });

    const dto = await harness.service.update('cfg-1', input, OWNER);

    const data = harness.embeddingModelConfig.update.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('apiKeyCipher');
    expect(data).not.toHaveProperty('apiKeyHint');
    expect(dto.dimensions).toBe(1536);
  });

  it('apiKey = null 显式清除会被拒绝：千问云必须留有 Key', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-1', apiKeyCipher: 'v1:aaa:bbb:ccc', apiKeyHint: '1234' }),
    ]);
    const input = throughPipe(UpdateEmbeddingModelConfigInputSchema, { apiKey: null });

    const error = await captureError(() => harness.service.update('cfg-1', input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
    expect(harness.embeddingModelConfig.update).not.toHaveBeenCalled();
    expect(harness.row('cfg-1')!.apiKeyHint).toBe('1234');
  });

  it('apiKey = 新值时重新加密，库里不落明文', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1' })]);
    const input = throughPipe(UpdateEmbeddingModelConfigInputSchema, { apiKey: 'sk-brand-new-9999' });

    const dto = await harness.service.update('cfg-1', input, OWNER);

    const data = harness.embeddingModelConfig.update.mock.calls[0]![0].data as {
      apiKeyCipher: string;
      apiKeyHint: string;
    };
    expect(data.apiKeyCipher).not.toContain('sk-brand-new-9999');
    expect(decryptSecret(data.apiKeyCipher, TEST_SECRET)).toBe('sk-brand-new-9999');
    expect(data.apiKeyHint).toBe('9999');
    expect(dto.hasApiKey).toBe(true);
  });

  it('DTO 结构上不存在 apiKey / apiKeyCipher', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-1', apiKeyCipher: 'v1:aaa:bbb:ccc', apiKeyHint: '1234' }),
    ]);

    const dto = (await harness.service.list(OWNER)).items[0]!;

    expect(dto).not.toHaveProperty('apiKey');
    expect(dto).not.toHaveProperty('apiKeyCipher');
    expect(dto.hasApiKey).toBe(true);
    expect(dto.apiKeyHint).toBe('1234');
  });

  it('创建时同样只落密文', async () => {
    const harness = createHarness([]);
    const input = throughPipe(CreateEmbeddingModelConfigInputSchema, CREATE_BODY);

    const result = await harness.service.create(input, OWNER);
    const dto = result.items[0]!;

    const stored = harness.row('cfg-new-1')!;
    expect(stored.apiKeyCipher).not.toContain('sk-test-key-1234');
    expect(decryptSecret(stored.apiKeyCipher!, TEST_SECRET)).toBe('sk-test-key-1234');
    expect(dto).not.toHaveProperty('apiKey');
    expect(dto.hasApiKey).toBe(true);
    expect(dto.apiKeyHint).toBe('1234');
  });

  it('空串 API Key 在契约层被拒绝（避免与「清除」混淆）', () => {
    expect(() => throughPipe(UpdateEmbeddingModelConfigInputSchema, { apiKey: '' })).toThrow();
  });

  it('服务端未配置加密密钥时保存 Key 返回 503', async () => {
    delete process.env.LLM_CONFIG_SECRET;
    const harness = createHarness([]);
    const input = throughPipe(CreateEmbeddingModelConfigInputSchema, CREATE_BODY);

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.getStatus?.()).toBe(503);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_SECRET_UNAVAILABLE);
  });
});

describe('EmbeddingModelConfigService：SSRF 拦截', () => {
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
    ['http://localhost:1234/v1', 'localhost'],
  ])('拒绝指向内网的地址 %s（%s）', async (baseUrl) => {
    const harness = createHarness([]);
    const input = throughPipe(CreateEmbeddingModelConfigInputSchema, { ...CREATE_BODY, baseUrl });

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.VALIDATION_ERROR);
    expect((error.getResponse?.() as { message: string }).message).toContain('内网');
  });

  it('LLM_ALLOW_PRIVATE_BASE_URL=true 时允许自建本地端点', async () => {
    process.env.LLM_ALLOW_PRIVATE_BASE_URL = 'true';
    const harness = createHarness([]);
    const input = throughPipe(CreateEmbeddingModelConfigInputSchema, {
      ...CREATE_BODY,
      baseUrl: 'http://127.0.0.1:11434/v1',
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items[0]!.baseUrl).toBe('http://127.0.0.1:11434/v1');
  });

  it('更新时改地址同样受拦截', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1' })]);
    const input = throughPipe(UpdateEmbeddingModelConfigInputSchema, {
      baseUrl: 'http://169.254.169.254/v1',
    });

    const error = await captureError(() => harness.service.update('cfg-1', input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(harness.embeddingModelConfig.update).not.toHaveBeenCalled();
  });
});

describe('EmbeddingModelConfigService：供应商白名单（仅千问云）', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('契约层只接受千问云', () => {
    expect(() =>
      throughPipe(CreateEmbeddingModelConfigInputSchema, { ...CREATE_BODY, provider: 'deepseek' }),
    ).toThrow();
    expect(() =>
      throughPipe(UpdateEmbeddingModelConfigInputSchema, { provider: 'openai_compatible' }),
    ).toThrow();
  });

  it('服务层对绕过契约的非千问供应商返回 400，且一行都不写', async () => {
    const harness = createHarness([]);

    const error = await captureError(() =>
      harness.service.create(
        {
          ...CREATE_BODY,
          provider: 'deepseek' as unknown as EmbeddingProvider,
          isDefault: false,
        },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
    expect((error.getResponse?.() as { message: string }).message).toContain('千问');
    expect(harness.embeddingModelConfig.create).not.toHaveBeenCalled();
  });

  it('测试接口同样拒绝非千问供应商', async () => {
    const harness = createHarness([]);

    const error = await captureError(() =>
      harness.service.testModel(
        {
          provider: 'minimax' as unknown as EmbeddingProvider,
          baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
          modelId: 'text-embedding-v3',
          apiKey: 'sk-test-key-1234',
        },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
  });
});

describe('EmbeddingModelConfigService：数量上限与默认项', () => {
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
    const input = throughPipe(CreateEmbeddingModelConfigInputSchema, {
      provider: 'qianwen',
      baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
      apiKey: 'sk-test-key-1234',
      models: [
        { modelId: 'model-11', displayName: 'model-11', dimensions: 1024, maxInputTokens: 8192 },
      ],
    });

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getStatus?.()).toBe(409);
    expect(harness.embeddingModelConfig.create).not.toHaveBeenCalled();
  });

  it('设为默认时会先清掉该用户此前的默认项', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-old', isDefault: true }),
      makeRow({ id: 'cfg-new', isDefault: false }),
    ]);
    const input = throughPipe(UpdateEmbeddingModelConfigInputSchema, { isDefault: true });

    await harness.service.update('cfg-new', input, OWNER);

    expect(harness.row('cfg-old')!.isDefault).toBe(false);
    expect(harness.row('cfg-new')!.isDefault).toBe(true);
  });

  it('内置供应商缺 API Key 返回 400', async () => {
    const harness = createHarness([]);
    // 绕过契约层，直接构造服务入参，验证服务层自身也有守卫
    const error = await captureError(() =>
      harness.service.create(
        {
          provider: 'qianwen',
          baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
          models: [
            {
              modelId: 'text-embedding-v3',
              displayName: 'Text Embedding v3',
              dimensions: 1024,
              maxInputTokens: 8192,
            },
          ],
          isDefault: false,
        },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
  });

  it('已保存的密文可被测试链路解密使用', async () => {
    const harness = createHarness([
      makeRow({
        id: 'cfg-1',
        apiKeyCipher: encryptSecret('sk-saved-key-5678', TEST_SECRET),
        apiKeyHint: '5678',
      }),
    ]);
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
      jsonResponse({ model: 'demo-embedding', data: [{ embedding: [0.1, 0.2, 0.3] }] }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await harness.service.testModel(
      {
        provider: 'qianwen',
        baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
        modelId: 'demo-embedding',
        configId: 'cfg-1',
      },
      OWNER,
    );

    expect(result.ok).toBe(true);
    const headers = (fetchMock.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-saved-key-5678');
  });
});

describe('EmbeddingModelConfigService：上游调用与解析', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('测试成功时回报实际维度、向量预览与用量，且不下发 dimensions 参数', async () => {
    const harness = createHarness([]);
    const embedding = Array.from({ length: 1024 }, (_, index) => index / 1024);
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
      jsonResponse({
        model: 'text-embedding-v3',
        data: [{ embedding }],
        usage: { prompt_tokens: 7, total_tokens: 7 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await harness.service.testModel(
      {
        provider: 'qianwen',
        baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
        modelId: 'text-embedding-v3',
        dimensions: 1024,
        apiKey: 'sk-test-key-1234',
      },
      OWNER,
    );

    expect(result.ok).toBe(true);
    expect(result.dimensions).toBe(1024);
    expect(result.dimensionMismatch).toBe(false);
    expect(result.vectorPreview).toHaveLength(8);
    expect(result.usage?.totalTokens).toBe(7);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://maas.qianwenaiapi.com/compatible-mode/v1/embeddings');
    const body = JSON.parse((init as RequestInit).body as string) as Record<string, unknown>;
    expect(body.model).toBe('text-embedding-v3');
    expect(body).not.toHaveProperty('dimensions');
  });

  it('实际维度与配置不一致时只标记 mismatch，不阻断', async () => {
    const harness = createHarness([]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ data: [{ embedding: [0.1, 0.2, 0.3] }] })),
    );

    const result = await harness.service.testModel(
      {
        provider: 'qianwen',
        baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
        modelId: 'demo-embedding',
        dimensions: 1536,
        apiKey: 'sk-test-key-1234',
      },
      OWNER,
    );

    expect(result.ok).toBe(true);
    expect(result.dimensions).toBe(3);
    expect(result.dimensionMismatch).toBe(true);
  });

  it('上游 401 以 ok=false 返回 200，并带上可读原因', async () => {
    const harness = createHarness([]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { message: 'invalid api key' } }, 401)),
    );

    const result = await harness.service.testModel(
      {
        provider: 'qianwen',
        baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
        modelId: 'demo-embedding',
        apiKey: 'sk-bad-key',
      },
      OWNER,
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
    expect(result.message).toContain('invalid api key');
    expect(result.dimensions).toBeNull();
  });

  it('响应里没有向量数据时判为不可用', async () => {
    const harness = createHarness([]);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [] })));

    const result = await harness.service.testModel(
      {
        provider: 'qianwen',
        baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
        modelId: 'demo-embedding',
        apiKey: 'sk-test-key-1234',
      },
      OWNER,
    );

    expect(result.ok).toBe(false);
    expect(result.message).toContain('没有向量数据');
  });

  it('网络不可达时以 ok=false 返回，不抛异常', async () => {
    const harness = createHarness([]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    );

    const result = await harness.service.testModel(
      {
        provider: 'qianwen',
        baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
        modelId: 'demo-embedding',
        apiKey: 'sk-test-key-1234',
      },
      OWNER,
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBeNull();
  });

  it('拉取模型列表标注哪些看起来像向量模型', async () => {
    const harness = createHarness([]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          data: [{ id: 'text-embedding-v3' }, { id: 'gpt-4o' }, { id: 'BAAI/bge-m3' }],
        }),
      ),
    );

    const result = await harness.service.probeModels(
      { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test-key-1234' },
      OWNER,
    );

    expect(result.items.map((item) => item.looksLikeEmbedding)).toEqual([true, false, true]);
  });

  it('拉取模型列表失败返回 502', async () => {
    const harness = createHarness([]);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'nope' }, 500)));

    const error = await captureError(() =>
      harness.service.probeModels(
        { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test-key-1234' },
        OWNER,
      ),
    );

    expect(error.getStatus?.()).toBe(502);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_UPSTREAM_ERROR);
  });
});
