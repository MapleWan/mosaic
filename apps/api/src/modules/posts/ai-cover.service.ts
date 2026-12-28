import { BadGatewayException, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  ErrorCode,
  MAX_AI_COVER_HINT_CHARS,
  MAX_AI_SUMMARY_OUTPUT_CHARS,
  type AiCoverInput,
  type AiCoverResultDto,
  type Viewer,
} from '@maple/shared';
import sharp from 'sharp';
import type { UploadedFileLike } from '../../common/http/uploaded-file.js';
import { ImageGenClientService } from '../llm/image-gen-client.service.js';
import { ImagesService, SHARP_READ_OPTIONS } from '../images/images.service.js';

/**
 * AI 生成封面：编辑器「AI 生成封面」按钮的编排层。
 *
 * 链路：标题 + 摘要拼生图提示词 → ImageGenClientService 出图（字节）→
 * 非 16:9 的图居中裁切 → ImagesService 转存图片库 → 回 ImageDto。
 *
 * 与 summarize / suggestMetadata 的分工一致：不写 posts 表、不写审计，
 * 采纳与否由用户在编辑器里决定（写 meta.cover 后走自动保存）。
 * 唯一的落库副作用是图片进素材库——MiniMax 的临时 URL 约 24h 失效，
 * 必须先转存；未采纳的图用户可在图片库里删除。
 *
 * 提示词不走 LLM 改写：标题 + 摘要直接模板拼接，image-01 自带
 * prompt_optimizer 官方优化，少一次 LLM 调用更快也更省。
 */

/** 封面统一 16:9：与文章卡片 / 编辑器封面预览的比例一致 */
const COVER_RATIO = 16 / 9;
/** 比例偏差在此容差内视为已是 16:9，不再裁切（image-01 原生 16:9 出图） */
const RATIO_TOLERANCE = 0.02;

@Injectable()
export class AiCoverService {
  constructor(
    private readonly imageGen: ImageGenClientService,
    private readonly images: ImagesService,
  ) {}

  async generateCover(viewer: Viewer, input: AiCoverInput): Promise<AiCoverResultDto> {
    const userId = viewer.user?.id;
    if (!viewer.authenticated || !userId) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: ErrorCode.UNAUTHORIZED,
        message: '请先登录',
      });
    }

    const title = input.title.trim();
    const prompt = buildCoverPrompt(
      title,
      input.summary?.trim().slice(0, MAX_AI_SUMMARY_OUTPUT_CHARS) ?? '',
      input.hint?.trim().slice(0, MAX_AI_COVER_HINT_CHARS) ?? '',
    );

    const generated = await this.imageGen.generate(userId, { prompt, aspectRatio: '16:9' });
    const cropped = await this.cropToCoverRatio(generated.buffer);

    const file: UploadedFileLike = {
      fieldname: 'files',
      originalname: `AI封面-${title.slice(0, 30)}.jpg`,
      encoding: 'binary',
      mimetype: cropped ? 'image/jpeg' : generated.mime,
      size: (cropped ?? generated.buffer).byteLength,
      buffer: cropped ?? generated.buffer,
    };
    // 与编辑器上传封面同口径：归当前空间、private、写作素材（图片库可见）
    const [image] = await this.images.upload([file], input.spaceId, 'private', viewer);
    if (!image) {
      throw new BadGatewayException({
        statusCode: 502,
        code: ErrorCode.LLM_UPSTREAM_ERROR,
        message: '封面已生成但存入图片库失败，请重试',
      });
    }

    return { image, model: generated.model };
  }

  /**
   * 居中裁切到 16:9。
   *
   * image-01 原生按 aspect_ratio 出 16:9，直接原样保留（返回 null）；
   * H3 端点只支持方形尺寸，出的是 2048x2048，这里裁掉上下留主体。
   * 裁切后统一转 jpeg（插画 / 摄影类封面不需要无损 png 的体积）。
   */
  private async cropToCoverRatio(buffer: Buffer): Promise<Buffer | null> {
    let width: number;
    let height: number;
    try {
      const metadata = await sharp(buffer, SHARP_READ_OPTIONS).metadata();
      if (!metadata.width || !metadata.height) throw new Error('missing size');
      width = metadata.width;
      height = metadata.height;
    } catch {
      throw new BadGatewayException({
        statusCode: 502,
        code: ErrorCode.LLM_UPSTREAM_ERROR,
        message: '生成的图片无法解析，请重试',
      });
    }

    const ratio = width / height;
    if (Math.abs(ratio - COVER_RATIO) <= RATIO_TOLERANCE) return null;

    const cropWidth = ratio > COVER_RATIO ? Math.round(height * COVER_RATIO) : width;
    const cropHeight = ratio > COVER_RATIO ? height : Math.round(width / COVER_RATIO);
    try {
      return await sharp(buffer, SHARP_READ_OPTIONS)
        .extract({
          left: Math.floor((width - cropWidth) / 2),
          top: Math.floor((height - cropHeight) / 2),
          width: cropWidth,
          height: cropHeight,
        })
        .jpeg({ quality: 90 })
        .toBuffer();
    } catch {
      throw new BadGatewayException({
        statusCode: 502,
        code: ErrorCode.LLM_UPSTREAM_ERROR,
        message: '生成的图片裁切失败，请重试',
      });
    }
  }
}

/**
 * 封面生图提示词模板。
 *
 * 硬性要求里最重要的是「画面无文字」：生图模型画中文极易出错字，
 * 封面标题由前端卡片自己渲染，图里再带字只会翻车。
 */
function buildCoverPrompt(title: string, summary: string, hint: string): string {
  const lines = [
    '为中文博客文章绘制一张封面插画。',
    `文章标题：《${title}》`,
  ];
  if (summary) {
    lines.push(`文章摘要：${summary}`);
  }
  lines.push(
    '',
    '要求：横版 16:9 构图，主体明确、画面干净、留白得当；',
    '现代插画风格，色彩和谐，适合作为技术 / 生活类博客的文章头图；',
    '画面中不要出现任何文字、字母、数字、水印或标志。',
  );
  if (hint) {
    lines.push('', `风格补充：${hint}`);
  }
  return lines.join('\n');
}