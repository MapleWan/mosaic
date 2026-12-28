import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ErrorCode } from '@maple/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageGenCredential } from './image-gen-model-config.service.js';
import { ImageGenClientService } from './image-gen-client.service.js';
import type { ImageGenModelConfigService } from './image-gen-model-config.service.js';

/**
 * 生图客户端回归：这是唯一把文生图密文解成明文并真实请求上游的地方，
 * 端点形态（image-01 原生 vs H3 兼容）、SSRF、失败语义（业务动作必须抛 502）
 * 一旦出错，封面链路要么白扣费要么把内网口子打开。
 */
const CREDENTIAL: ImageGenCredential = {
  configId: 'cfg-1',
  displayName: '主力生图',
  baseUrl: 'https://api.minimaxi.com/v1',
  modelId: 'image-01',
  apiKey: 'sk-test-key-1234',
};

function createHarness(credential: ImageGenCredential | null = CREDENTIAL) {
  const configs = {
    resolveForUse: vi.fn(async () => credential),
  };
  const service = new ImageGenClientService(configs as unknown as ImageGenModelConfigService);
  return { service, configs };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function imageResponse(bytes: Buffer): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { 'Content-Type': 'image/jpeg' },
  });
}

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

const INPUT = { prompt: '为文章《测试》画封面', aspectRatio: '16:9' as const };
const IMAGE_BYTES = Buffer.from('fake-jpeg-bytes');

describe('ImageGenClientService：凭据与端点形态', () => {
  beforeEach(() => {
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
    vi.unstubAllGlobals();
  });

  it('未配置文生图模型时抛 503（引导去设置页）', async () => {
    const harness = createHarness(null);

    const error = await captureError(() => harness.service.generate('user-1', INPUT));

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.getStatus?.()).toBe(503);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.AGENT_MODEL_UNAVAILABLE);
    expect((error.getResponse?.() as { message: string }).message).toContain('文生图');
  });

  it('image-01 走原生端点：aspect_ratio=16:9 + prompt_optimizer，下载临时 URL 成字节', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          data: { image_urls: ['https://cdn.minimaxi.com/tmp/cover.jpeg'] },
          base_resp: { status_code: 0 },
        }),
      )
      .mockResolvedValueOnce(imageResponse(IMAGE_BYTES));
    vi.stubGlobal('fetch', fetchMock);
    const harness = createHarness();

    const result = await harness.service.generate('user-1', INPUT);

    expect(harness.configs.resolveForUse).toHaveBeenCalledWith('user-1');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.minimaxi.com/v1/image_generation');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-key-1234');
    expect(init.redirect).toBe('error');
    const body = JSON.parse(init.body as string);
    expect(body.aspect_ratio).toBe('16:9');
    expect(body.prompt_optimizer).toBe(true);
    expect(body.response_format).toBe('url');
    expect(body).not.toHaveProperty('size');

    // 第二次 fetch 是转存下载：同样禁重定向
    const [downloadUrl, downloadInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(downloadUrl).toBe('https://cdn.minimaxi.com/tmp/cover.jpeg');
    expect(downloadInit.redirect).toBe('error');

    expect(result.buffer.equals(IMAGE_BYTES)).toBe(true);
    expect(result.model).toEqual({ id: 'cfg-1', displayName: '主力生图', provider: 'minimax' });
  });

  it('H3 系列切到 OpenAI 兼容端点：方形 size，不带 image-01 专用参数', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ url: 'https://cdn.minimaxi.com/tmp/h3.jpeg' }] }))
      .mockResolvedValueOnce(imageResponse(IMAGE_BYTES));
    vi.stubGlobal('fetch', fetchMock);
    const harness = createHarness({ ...CREDENTIAL, modelId: 'MiniMax-H3-Image' });

    await harness.service.generate('user-1', INPUT);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.minimaxi.com/v1/images/generations');
    const body = JSON.parse(init.body as string);
    expect(body.size).toBe('2048x2048');
    expect(body).not.toHaveProperty('aspect_ratio');
    expect(body).not.toHaveProperty('prompt_optimizer');
  });

  it('只回 base64 时直接解码，不发下载请求', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ b64_json: IMAGE_BYTES.toString('base64') }] }));
    vi.stubGlobal('fetch', fetchMock);
    const harness = createHarness({ ...CREDENTIAL, modelId: 'MiniMax-H3-Image' });

    const result = await harness.service.generate('user-1', INPUT);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.buffer.equals(IMAGE_BYTES)).toBe(true);
  });
});

describe('ImageGenClientService：失败语义（业务动作一律抛 502）', () => {
  beforeEach(() => {
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
  });

  afterEach(() => {
    delete process.env.LLM_ALLOW_PRIVATE_BASE_URL;
    vi.unstubAllGlobals();
  });

  it('HTTP 200 但 base_resp 非 0（余额不足 1008）抛 502 并带原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ data: null, base_resp: { status_code: 1008, status_msg: 'insufficient balance' } }),
      ),
    );
    const harness = createHarness();

    const error = await captureError(() => harness.service.generate('user-1', INPUT));

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_UPSTREAM_ERROR);
    expect((error.getResponse?.() as { message: string }).message).toContain('insufficient balance');
  });

  it('HTTP 402 抛 502 并带上游原因摘要', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { message: 'balance not enough' } }, 402)),
    );
    const harness = createHarness();

    const error = await captureError(() => harness.service.generate('user-1', INPUT));

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error.getResponse?.() as { message: string }).message).toContain('balance not enough');
  });

  it('响应里没有图片数据抛 502', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: { image_urls: [] } })));
    const harness = createHarness();

    const error = await captureError(() => harness.service.generate('user-1', INPUT));

    expect((error.getResponse?.() as { message: string }).message).toContain('没有图片数据');
  });

  it('网络层失败（不可达 / 超时）抛 502 而不是裸异常', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('connect ECONNREFUSED');
      }),
    );
    const harness = createHarness();

    const error = await captureError(() => harness.service.generate('user-1', INPUT));

    expect(error).toBeInstanceOf(BadGatewayException);
  });

  it('上游返回内网图片地址时拒绝下载（SSRF）', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: { image_urls: ['http://169.254.169.254/latest/meta-data'] } }));
    vi.stubGlobal('fetch', fetchMock);
    const harness = createHarness();

    const error = await captureError(() => harness.service.generate('user-1', INPUT));

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error.getResponse?.() as { message: string }).message).toContain('不受信任');
    // 只发了生图请求，没对内网地址发下载
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('下载失败（404）抛 502', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ data: { image_urls: ['https://cdn.minimaxi.com/tmp/gone.jpeg'] } }))
        .mockResolvedValueOnce(new Response('gone', { status: 404 })),
    );
    const harness = createHarness();

    const error = await captureError(() => harness.service.generate('user-1', INPUT));

    expect((error.getResponse?.() as { message: string }).message).toContain('下载');
  });

  it('图片超过 10MB 时抛 502（转存也进不去图片库）', async () => {
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 1);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ data: { image_urls: ['https://cdn.minimaxi.com/tmp/big.jpeg'] } }))
        .mockResolvedValueOnce(imageResponse(oversized)),
    );
    const harness = createHarness();

    const error = await captureError(() => harness.service.generate('user-1', INPUT));

    expect((error.getResponse?.() as { message: string }).message).toContain('10MB');
  });
});