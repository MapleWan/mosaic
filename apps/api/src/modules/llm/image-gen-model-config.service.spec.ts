import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CreateImageGenModelConfigInputSchema,
  ErrorCode,
  UpdateImageGenModelConfigInputSchema,
  type ImageGenProvider,
  type Viewer,
} from '@maple/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZodType } from 'zod';
import { decryptSecret } from '../../common/crypto/secret-box.js';
import { markProvidedFields } from '../../common/patch/provided-fields.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import { ImageGenModelConfigService } from './image-gen-model-config.service.js';

/**
 * 服务层回归（安全语义级）：文生图模型配置与 LLM / embedding 配置同属「用户级 + 带凭据」的敏感资源，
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
  provider: ImageGenProvider;
  baseUrl: string;
  apiKeyCipher: string | null;
  apiKeyHint: string | null;
  modelId: string;
  displayName: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function makeRow(overrides: Partial<FakeRow> = {}): FakeRow {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: 'cfg-1',
    userId: OWNER.user!.id,
    provider: 'minimax',
    baseUrl: 'https://api.minimaxi.com/v1',
    apiKeyCipher: 'v1:aaaa:bbbb:cccc',
    apiKeyHint: '1234',
    modelId: 'image-01',
    displayName: 'image-01',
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

  const imageGenModelConfig = {
    findMany: vi.fn(
      async (args: { where: { userId: string }; orderBy?: unknown; select?: Record<string, boolean> }) => {
        const matched = store.filter((row) => row.userId === args.where.userId);
        return matched.map((row) => project(row, args.select) as unknown as FakeRow);
      },
    ),
    findFirst: vi.fn(
      async (args: { where: { id?: string; userId: string }; select?: Record<string, boolean> }) => {
        const found = store.find(
          (row) =>
            row.userId === args.where.userId &&
            (args.where.id === undefined || row.id === args.where.id),
        );
        return found ? (project(found, args.select) as unknown as FakeRow) : null;
      },
    ),
    create: vi.fn(async (args: { data: Record<string, unknown>; select?: Record<string, boolean> }) => {
      seq += 1;
      const now = new Date();
      const row: FakeRow = {
        id: `cfg-new-${seq}`,
        userId: '',
        provider: 'minimax',
        baseUrl: '',
        apiKeyCipher: null,
        apiKeyHint: null,
        modelId: '',
        displayName: '',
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
        where: { userId: string; isDefault?: boolean };
        data: Record<string, unknown>;
      }) => {
        let affected = 0;
        for (const row of store) {
          const where = args.where;
          if (row.userId !== where.userId) continue;
          if (where.isDefault !== undefined && row.isDefault !== where.isDefault) continue;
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
    imageGenModelConfig,
    $transaction: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(prisma)),
  };

  const service = new ImageGenModelConfigService(prisma as unknown as PrismaService);

  return {
    service,
    store,
    imageGenModelConfig,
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
  provider: 'minimax',
  baseUrl: 'https://api.minimaxi.com/v1',
  apiKey: 'sk-test-key-1234',
  models: [{ modelId: 'image-01', displayName: 'image-01' }],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ImageGenModelConfigService：用户隔离', () => {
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
    expect(harness.imageGenModelConfig.findMany.mock.calls[0]![0].where).toEqual({
      userId: OWNER.user!.id,
    });
  });

  it('更新他人配置返回 404（不泄露该 ID 是否存在）', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);
    const input = throughPipe(UpdateImageGenModelConfigInputSchema, { displayName: '改名' });

    const error = await captureError(() => harness.service.update('cfg-theirs', input, OWNER));

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getStatus?.()).toBe(404);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.NOT_FOUND);
    expect(harness.imageGenModelConfig.update).not.toHaveBeenCalled();
  });

  it('删除他人配置返回 404，且不触发 delete', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);

    const error = await captureError(() => harness.service.remove('cfg-theirs', OWNER));

    expect(error).toBeInstanceOf(NotFoundException);
    expect(harness.imageGenModelConfig.delete).not.toHaveBeenCalled();
    expect(harness.store).toHaveLength(1);
  });

  it('configId 指向他人配置时测试同样 404', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-theirs', userId: OTHER.user!.id })]);

    const error = await captureError(() =>
      harness.service.testModel(
        {
          provider: 'minimax',
          baseUrl: 'https://api.minimaxi.com/v1',
          modelId: 'image-01',
          configId: 'cfg-theirs',
        },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(NotFoundException);
  });
});

describe('ImageGenModelConfigService：API Key 三态与脱敏', () => {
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
    const input = throughPipe(UpdateImageGenModelConfigInputSchema, { displayName: '主力生图' });

    const dto = await harness.service.update('cfg-1', input, OWNER);

    const data = harness.imageGenModelConfig.update.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('apiKeyCipher');
    expect(data).not.toHaveProperty('apiKeyHint');
    expect(dto.displayName).toBe('主力生图');
  });

  it('apiKey = null 显式清除会被拒绝：MiniMax 必须留有 Key', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-1', apiKeyCipher: 'v1:aaa:bbb:ccc', apiKeyHint: '1234' }),
    ]);
    const input = throughPipe(UpdateImageGenModelConfigInputSchema, { apiKey: null });

    const error = await captureError(() => harness.service.update('cfg-1', input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
    expect(harness.imageGenModelConfig.update).not.toHaveBeenCalled();
    expect(harness.row('cfg-1')!.apiKeyHint).toBe('1234');
  });

  it('apiKey = 新值时重新加密，库里不落明文', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1' })]);
    const input = throughPipe(UpdateImageGenModelConfigInputSchema, { apiKey: 'sk-brand-new-9999' });

    const dto = await harness.service.update('cfg-1', input, OWNER);

    const data = harness.imageGenModelConfig.update.mock.calls[0]![0].data as {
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
    const input = throughPipe(CreateImageGenModelConfigInputSchema, CREATE_BODY);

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
    expect(() => throughPipe(UpdateImageGenModelConfigInputSchema, { apiKey: '' })).toThrow();
  });

  it('服务端未配置加密密钥时保存 Key 返回 503', async () => {
    delete process.env.LLM_CONFIG_SECRET;
    const harness = createHarness([]);
    const input = throughPipe(CreateImageGenModelConfigInputSchema, CREATE_BODY);

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.getStatus?.()).toBe(503);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_SECRET_UNAVAILABLE);
  });
});

describe('ImageGenModelConfigService：SSRF 拦截', () => {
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
    const input = throughPipe(CreateImageGenModelConfigInputSchema, { ...CREATE_BODY, baseUrl });

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus?.()).toBe(400);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.VALIDATION_ERROR);
    expect((error.getResponse?.() as { message: string }).message).toContain('内网');
  });

  it('LLM_ALLOW_PRIVATE_BASE_URL=true 时允许自建本地端点', async () => {
    process.env.LLM_ALLOW_PRIVATE_BASE_URL = 'true';
    const harness = createHarness([]);
    const input = throughPipe(CreateImageGenModelConfigInputSchema, {
      ...CREATE_BODY,
      baseUrl: 'http://127.0.0.1:11434/v1',
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items[0]!.baseUrl).toBe('http://127.0.0.1:11434/v1');
  });

  it('更新时改地址同样受拦截', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1' })]);
    const input = throughPipe(UpdateImageGenModelConfigInputSchema, {
      baseUrl: 'http://169.254.169.254/v1',
    });

    const error = await captureError(() => harness.service.update('cfg-1', input, OWNER));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(harness.imageGenModelConfig.update).not.toHaveBeenCalled();
  });
});

describe('ImageGenModelConfigService：供应商白名单（仅 MiniMax）', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('契约层只接受 MiniMax', () => {
    expect(() =>
      throughPipe(CreateImageGenModelConfigInputSchema, { ...CREATE_BODY, provider: 'qianwen' }),
    ).toThrow();
    expect(() =>
      throughPipe(UpdateImageGenModelConfigInputSchema, { provider: 'deepseek' }),
    ).toThrow();
  });

  it('服务层对绕过契约的非 MiniMax 供应商返回 400，且一行都不写', async () => {
    const harness = createHarness([]);

    const error = await captureError(() =>
      harness.service.create(
        {
          ...CREATE_BODY,
          provider: 'qianwen' as unknown as ImageGenProvider,
          isDefault: false,
        },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error.getResponse?.() as { message: string }).message).toContain('MiniMax');
    expect(harness.store).toHaveLength(0);
  });
});

describe('ImageGenModelConfigService：默认唯一与名额', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  it('批量新增时默认标记只落在第一个模型，且清掉旧默认', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-old', isDefault: true })]);
    const input = throughPipe(CreateImageGenModelConfigInputSchema, {
      ...CREATE_BODY,
      isDefault: true,
      models: [
        { modelId: 'image-01', displayName: 'image-01' },
        { modelId: 'MiniMax-H3-Image', displayName: 'MiniMax-H3-Image' },
      ],
    });

    const result = await harness.service.create(input, OWNER);

    expect(result.items[0]!.isDefault).toBe(true);
    expect(result.items[1]!.isDefault).toBe(false);
    expect(harness.row('cfg-old')!.isDefault).toBe(false);
  });

  it('更新 isDefault=true 时清掉其它默认', async () => {
    const harness = createHarness([
      makeRow({ id: 'cfg-old', isDefault: true }),
      makeRow({ id: 'cfg-2', isDefault: false }),
    ]);
    const input = throughPipe(UpdateImageGenModelConfigInputSchema, { isDefault: true });

    const dto = await harness.service.update('cfg-2', input, OWNER);

    expect(dto.isDefault).toBe(true);
    expect(harness.row('cfg-old')!.isDefault).toBe(false);
  });

  it('超过供应商名额时返回 409，且一行都不写', async () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      makeRow({ id: `cfg-${index}`, modelId: `image-01-${index}` }),
    );
    const harness = createHarness(rows);
    const input = throughPipe(CreateImageGenModelConfigInputSchema, CREATE_BODY);

    const error = await captureError(() => harness.service.create(input, OWNER));

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getStatus?.()).toBe(409);
    expect(harness.store).toHaveLength(10);
  });

  it('同一批里重复选择同一模型在契约层被拒绝', () => {
    expect(() =>
      throughPipe(CreateImageGenModelConfigInputSchema, {
        ...CREATE_BODY,
        models: [
          { modelId: 'image-01', displayName: 'a' },
          { modelId: 'image-01', displayName: 'b' },
        ],
      }),
    ).toThrow();
  });
});

describe('ImageGenModelConfigService：testModel 请求形态与响应解析', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
    vi.unstubAllGlobals();
  });

  const TEST_INPUT = {
    provider: 'minimax' as const,
    baseUrl: 'https://api.minimaxi.com/v1',
    modelId: 'image-01',
    apiKey: 'sk-test-key-1234',
  };

  it('image-01 走原生端点：aspect_ratio + response_format=url，解析 data.image_urls', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        data: { image_urls: ['https://cdn.minimaxi.com/tmp/test.jpeg'] },
        base_resp: { status_code: 0, status_msg: 'success' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const harness = createHarness([]);

    const result = await harness.service.testModel(TEST_INPUT, OWNER);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.minimaxi.com/v1/image_generation');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-key-1234');
    expect(init.redirect).toBe('error');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('image-01');
    expect(body.aspect_ratio).toBe('1:1');
    expect(body.response_format).toBe('url');
    expect(body).not.toHaveProperty('size');

    expect(result.ok).toBe(true);
    expect(result.imageUrl).toBe('https://cdn.minimaxi.com/tmp/test.jpeg');
    expect(result.message).toBeNull();
  });

  it('H3 系列自动切到 OpenAI 兼容端点：size 像素，解析 data[].url', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ data: [{ url: 'https://cdn.minimaxi.com/tmp/h3.jpeg' }] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const harness = createHarness([]);

    const result = await harness.service.testModel(
      { ...TEST_INPUT, modelId: 'MiniMax-H3-Image' },
      OWNER,
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.minimaxi.com/v1/images/generations');
    const body = JSON.parse(init.body as string);
    expect(body.size).toBe('1024x1024');
    expect(body).not.toHaveProperty('aspect_ratio');
    // image-01 专用参数不能带给 H3 端点
    expect(body).not.toHaveProperty('prompt_optimizer');

    expect(result.ok).toBe(true);
    expect(result.imageUrl).toBe('https://cdn.minimaxi.com/tmp/h3.jpeg');
  });

  it('HTTP 200 但 base_resp 非 0（如余额不足 1008）按失败返回', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          data: null,
          base_resp: { status_code: 1008, status_msg: 'insufficient balance' },
        }),
      ),
    );
    const harness = createHarness([]);

    const result = await harness.service.testModel(TEST_INPUT, OWNER);

    expect(result.ok).toBe(false);
    expect(result.message).toContain('insufficient balance');
    expect(result.imageUrl).toBeNull();
  });

  it('HTTP 402 按失败返回并带上游原因摘要', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { message: 'balance not enough' } }, 402)),
    );
    const harness = createHarness([]);

    const result = await harness.service.testModel(TEST_INPUT, OWNER);

    expect(result.ok).toBe(false);
    expect(result.status).toBe(402);
    expect(result.message).toContain('balance not enough');
  });

  it('只回 base64 时 ok=true 但没有可预览链接', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ data: [{ b64_json: 'aGVsbG8=' }] })),
    );
    const harness = createHarness([]);

    const result = await harness.service.testModel(
      { ...TEST_INPUT, modelId: 'MiniMax-H3-Image' },
      OWNER,
    );

    expect(result.ok).toBe(true);
    expect(result.imageUrl).toBeNull();
  });

  it('响应里没有图片数据按失败返回', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: { image_urls: [] } })));
    const harness = createHarness([]);

    const result = await harness.service.testModel(TEST_INPUT, OWNER);

    expect(result.ok).toBe(false);
    expect(result.message).toContain('没有图片数据');
  });

  it('网络层失败（不可达 / 超时）以 ok=false 返回而不是抛异常', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('connect ECONNREFUSED');
      }),
    );
    const harness = createHarness([]);

    const result = await harness.service.testModel(TEST_INPUT, OWNER);

    expect(result.ok).toBe(false);
    expect(result.status).toBeNull();
  });

  it('缺 Key 且无 configId 时拒绝测试（400）', async () => {
    const harness = createHarness([]);

    const error = await captureError(() =>
      harness.service.testModel(
        { provider: 'minimax', baseUrl: TEST_INPUT.baseUrl, modelId: 'image-01' },
        OWNER,
      ),
    );

    expect(error).toBeInstanceOf(BadRequestException);
  });
});

describe('ImageGenModelConfigService：resolveForUse', () => {
  beforeEach(() => {
    process.env.LLM_CONFIG_SECRET = TEST_SECRET;
  });

  afterEach(() => {
    delete process.env.LLM_CONFIG_SECRET;
  });

  it('无配置 / 无 Key 时返回 null（降级而不是 5xx）', async () => {
    const harness = createHarness([makeRow({ id: 'cfg-1', apiKeyCipher: null })]);

    expect(await harness.service.resolveForUse(OWNER.user!.id)).toBeNull();
    expect(await harness.service.resolveForUse(OTHER.user!.id)).toBeNull();
  });
});