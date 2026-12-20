import { describe, expect, it, vi } from 'vitest';
import type { EmbeddingCredential, EmbeddingModelConfigService } from './embedding-model-config.service.js';
import { EmbeddingClientService, KNOWLEDGE_VECTOR_DIMENSIONS } from './embedding-client.service.js';

const CREDENTIAL: EmbeddingCredential = {
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  modelId: 'text-embedding-v3',
  apiKey: 'sk-test',
  dimensions: KNOWLEDGE_VECTOR_DIMENSIONS,
  maxInputTokens: 8192,
};

function vector(seed: number): number[] {
  return Array.from({ length: KNOWLEDGE_VECTOR_DIMENSIONS }, (_, i) => (i + seed) / 1000);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * 假凭据服务 + 假 fetch。
 * safeFetch 是实例字段，测试里直接替换成 mock，不碰真实网络。
 */
function makeService(credential: EmbeddingCredential | null) {
  const configs = { resolveForUse: vi.fn().mockResolvedValue(credential) } as unknown as EmbeddingModelConfigService;
  const service = new EmbeddingClientService(configs);
  const fetchMock = vi.fn();
  (service as unknown as { safeFetch: unknown }).safeFetch = fetchMock;
  return { service, fetchMock };
}

describe('EmbeddingClientService.embedTexts：环境态', () => {
  it('空文本列表直接 ready，不发请求', async () => {
    const { service, fetchMock } = makeService(CREDENTIAL);
    const outcome = await service.embedTexts('u1', []);
    expect(outcome.status).toBe('ready');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('没有凭据 → unavailable，不重试', async () => {
    const { service, fetchMock } = makeService(null);
    const outcome = await service.embedTexts('u1', ['你好']);
    expect(outcome.status).toBe('unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('凭据维度与知识库不符 → unavailable，不发请求', async () => {
    const { service, fetchMock } = makeService({ ...CREDENTIAL, dimensions: 1536 });
    const outcome = await service.embedTexts('u1', ['你好']);
    expect(outcome.status).toBe('unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('EmbeddingClientService.embedTexts：调用与归位', () => {
  it('上游乱序返回时按 index 归位，顺序与入参对齐', async () => {
    const { service, fetchMock } = makeService(CREDENTIAL);
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: [
          { index: 1, embedding: vector(1) },
          { index: 0, embedding: vector(0) },
        ],
      }),
    );
    const outcome = await service.embedTexts('u1', ['第一条', '第二条']);
    expect(outcome.status).toBe('ready');
    if (outcome.status !== 'ready') return;
    expect(outcome.modelId).toBe(CREDENTIAL.modelId);
    expect(outcome.vectors[0]).toEqual(vector(0));
    expect(outcome.vectors[1]).toEqual(vector(1));
  });

  it('超过单批上限时切批串行发送', async () => {
    const { service, fetchMock } = makeService(CREDENTIAL);
    fetchMock.mockImplementation(async () =>
      jsonResponse({
        data: Array.from({ length: 10 }, (_, i) => ({ index: i, embedding: vector(i) })),
      }),
    );
    const outcome = await service.embedTexts('u1', Array.from({ length: 12 }, (_, i) => `文${i}`));
    expect(outcome.status).toBe('ready');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    if (outcome.status !== 'ready') return;
    expect(outcome.vectors).toHaveLength(12);
  });

  it('5xx 属于可重试的 failed：重试一次仍失败才放弃', async () => {
    const { service, fetchMock } = makeService(CREDENTIAL);
    fetchMock.mockResolvedValue(jsonResponse({ error: 'boom' }, 503));
    const outcome = await service.embedTexts('u1', ['你好']);
    expect(outcome.status).toBe('failed');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('401 是配置错误：unavailable 且不重试', async () => {
    const { service, fetchMock } = makeService(CREDENTIAL);
    fetchMock.mockResolvedValue(jsonResponse({ error: 'unauthorized' }, 401));
    const outcome = await service.embedTexts('u1', ['你好']);
    expect(outcome.status).toBe('unavailable');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('响应条数与请求不符 → failed（半份向量没有意义）', async () => {
    const { service, fetchMock } = makeService(CREDENTIAL);
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ index: 0, embedding: vector(0) }] }));
    const outcome = await service.embedTexts('u1', ['一', '二']);
    expect(outcome.status).toBe('failed');
  });

  it('实际维度不符 → unavailable（重试也不会变对）', async () => {
    const { service, fetchMock } = makeService(CREDENTIAL);
    fetchMock.mockResolvedValue(
      jsonResponse({ data: [{ index: 0, embedding: [0.1, 0.2] }] }),
    );
    const outcome = await service.embedTexts('u1', ['你好']);
    expect(outcome.status).toBe('unavailable');
  });
});

describe('EmbeddingClientService.currentModelId', () => {
  it('有凭据返回模型名，解密失败（null）返回 null', async () => {
    const withCred = makeService(CREDENTIAL);
    await expect(withCred.service.currentModelId('u1')).resolves.toBe(CREDENTIAL.modelId);
    const without = makeService(null);
    await expect(without.service.currentModelId('u1')).resolves.toBeNull();
  });

  it('resolveForUse 抛异常时吞掉并返回 null（视为无配置）', async () => {
    const configs = {
      resolveForUse: vi.fn().mockRejectedValue(new Error('db down')),
    } as unknown as EmbeddingModelConfigService;
    const service = new EmbeddingClientService(configs);
    await expect(service.currentModelId('u1')).resolves.toBeNull();
  });
});
