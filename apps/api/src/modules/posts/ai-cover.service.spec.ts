import { BadGatewayException, UnauthorizedException } from '@nestjs/common';
import { ErrorCode, type ImageDto, type Viewer } from '@maple/shared';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { UploadedFileLike } from '../../common/http/uploaded-file.js';
import type { ImagesService } from '../images/images.service.js';
import type { GeneratedImage, ImageGenClientService } from '../llm/image-gen-client.service.js';
import { AiCoverService } from './ai-cover.service.js';

/**
 * AI 封面编排回归：提示词拼装、图片库转存口径（private / 当前空间）、
 * 16:9 裁切（H3 方形图必须裁，image-01 原生 16:9 必须透传）。
 * 生图与入库都用假依赖；裁切用真实 sharp 造图验证像素级结果。
 */
const VIEWER: Viewer = {
  authenticated: true,
  canEdit: true,
  user: { id: 'user-1', username: 'admin' },
};
const ANON: Viewer = { authenticated: false, canEdit: false };

const INPUT = {
  title: '在树莓派上跑本地大模型',
  summary: '记录一次完整的部署过程与踩坑。',
  hint: '换一个构图与配色，与上一版明显不同',
  spaceId: 'space-1',
};

async function solidImage(
  width: number,
  height: number,
  format: 'jpeg' | 'png' = 'jpeg',
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 100, b: 50 } },
  });
  return format === 'png' ? base.png().toBuffer() : base.jpeg().toBuffer();
}

function createHarness(buffer: Buffer, mime = 'image/jpeg') {
  const generated: GeneratedImage = {
    buffer,
    mime,
    model: { id: 'cfg-1', displayName: '主力生图', provider: 'minimax' },
  };
  const image: ImageDto = {
    id: 'img-1',
    spaceId: 'space-1',
    visibility: 'private',
    source: 'library',
    mime: 'image/jpeg',
    width: 1600,
    height: 900,
    sizeBytes: buffer.byteLength,
    originalName: 'AI封面.jpg',
    url: '/uploads/img-1.jpg',
    thumbUrl: '/uploads/img-1-thumb.jpg',
    createdAt: '2026-12-28T00:00:00.000Z',
  };
  const imageGen = { generate: vi.fn<ImageGenClientService['generate']>(async () => generated) };
  const images = { upload: vi.fn<ImagesService['upload']>(async () => [image]) };
  const service = new AiCoverService(
    imageGen as unknown as ImageGenClientService,
    images as unknown as ImagesService,
  );
  return { service, imageGen, images, generated, image };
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

function uploadedFile(images: { upload: ReturnType<typeof vi.fn> }): UploadedFileLike {
  const [files] = images.upload.mock.calls[0] as [UploadedFileLike[]];
  return files[0];
}

describe('AiCoverService：编排与提示词', () => {
  it('未登录抛 401，且不触发生图（不白扣费）', async () => {
    const harness = createHarness(await solidImage(1600, 900));

    const error = await captureError(() => harness.service.generateCover(ANON, INPUT));

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(error.getStatus?.()).toBe(401);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.UNAUTHORIZED);
    expect(harness.imageGen.generate).not.toHaveBeenCalled();
    expect(harness.images.upload).not.toHaveBeenCalled();
  });

  it('提示词拼入标题/摘要/hint，按 16:9 发起生图', async () => {
    const harness = createHarness(await solidImage(1600, 900));

    await harness.service.generateCover(VIEWER, INPUT);

    expect(harness.imageGen.generate).toHaveBeenCalledTimes(1);
    const [userId, request] = harness.imageGen.generate.mock.calls[0] as [
      string,
      { prompt: string; aspectRatio: string },
    ];
    expect(userId).toBe('user-1');
    expect(request.aspectRatio).toBe('16:9');
    expect(request.prompt).toContain(`《${INPUT.title}》`);
    expect(request.prompt).toContain(`文章摘要：${INPUT.summary}`);
    expect(request.prompt).toContain(`风格补充：${INPUT.hint}`);
    expect(request.prompt).toContain('不要出现任何文字');
  });

  it('无摘要/hint 时模板省略对应段落', async () => {
    const harness = createHarness(await solidImage(1600, 900));

    await harness.service.generateCover(VIEWER, { title: INPUT.title });

    const [, request] = harness.imageGen.generate.mock.calls[0] as [
      string,
      { prompt: string },
    ];
    expect(request.prompt).not.toContain('文章摘要');
    expect(request.prompt).not.toContain('风格补充');
    expect(request.prompt).toContain('横版 16:9');
  });

  it('按 private + 当前空间转存图片库，长标题文件名截断，返回 image + model', async () => {
    const harness = createHarness(await solidImage(1600, 900));
    const longTitle = '这是一个特别特别特别特别特别特别特别特别特别特别长的标题超过三十个字符';

    const result = await harness.service.generateCover(VIEWER, { ...INPUT, title: longTitle });

    expect(harness.images.upload).toHaveBeenCalledTimes(1);
    const [files, spaceId, visibility, viewer] = harness.images.upload.mock.calls[0] as [
      UploadedFileLike[],
      string | undefined,
      string,
      Viewer,
    ];
    expect(files).toHaveLength(1);
    expect(spaceId).toBe('space-1');
    expect(visibility).toBe('private');
    expect(viewer).toBe(VIEWER);
    expect(files[0].originalname).toBe(`AI封面-${longTitle.slice(0, 30)}.jpg`);
    expect(files[0].fieldname).toBe('files');
    expect(files[0].size).toBe(files[0].buffer.byteLength);
    expect(result.image).toBe(harness.image);
    expect(result.model).toEqual(harness.generated.model);
  });
});

describe('AiCoverService：16:9 裁切', () => {
  it('已是 16:9 的图原样透传（不重编码，mimetype 沿用上游）', async () => {
    const png = await solidImage(1600, 900, 'png');
    const harness = createHarness(png, 'image/png');

    await harness.service.generateCover(VIEWER, INPUT);

    const file = uploadedFile(harness.images);
    expect(file.buffer).toBe(png);
    expect(file.mimetype).toBe('image/png');
  });

  it('方形图（H3 出图）居中裁成 16:9 并转 jpeg', async () => {
    const harness = createHarness(await solidImage(512, 512, 'png'), 'image/png');

    await harness.service.generateCover(VIEWER, INPUT);

    const file = uploadedFile(harness.images);
    const metadata = await sharp(file.buffer).metadata();
    expect(metadata.width).toBe(512);
    expect(metadata.height).toBe(288);
    expect(metadata.format).toBe('jpeg');
    expect(file.mimetype).toBe('image/jpeg');
    expect(file.buffer).not.toBe(harness.generated.buffer);
  });

  it('超宽图裁宽而不是裁高', async () => {
    const harness = createHarness(await solidImage(2000, 500));

    await harness.service.generateCover(VIEWER, INPUT);

    const file = uploadedFile(harness.images);
    const metadata = await sharp(file.buffer).metadata();
    expect(metadata.width).toBe(Math.round((500 * 16) / 9));
    expect(metadata.height).toBe(500);
  });

  it('无法解析的图片字节抛 502，不入库', async () => {
    const harness = createHarness(Buffer.from('not-an-image'));

    const error = await captureError(() => harness.service.generateCover(VIEWER, INPUT));

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error.getStatus?.()).toBe(502);
    expect((error.getResponse?.() as { code: string }).code).toBe(ErrorCode.LLM_UPSTREAM_ERROR);
    expect((error.getResponse?.() as { message: string }).message).toContain('无法解析');
    expect(harness.images.upload).not.toHaveBeenCalled();
  });

  it('图片库返回空（入库失败）抛 502 而不是把 undefined 当封面', async () => {
    const harness = createHarness(await solidImage(1600, 900));
    harness.images.upload.mockResolvedValueOnce([]);

    const error = await captureError(() => harness.service.generateCover(VIEWER, INPUT));

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error.getStatus?.()).toBe(502);
    expect((error.getResponse?.() as { message: string }).message).toContain('存入图片库失败');
  });
});