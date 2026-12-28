import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ErrorCode, isMiniMaxH3ModelId, isPrivateLlmBaseUrl } from '@maple/shared';
import { ImageGenModelConfigService } from './image-gen-model-config.service.js';
import {
  extractGeneratedImage,
  isRecord,
  summarizeUpstreamError,
} from './image-gen-upstream.util.js';

/**
 * 文生图客户端：封面生成等「服务端真实出图」链路的唯一入口。
 *
 * 与 ChatModelFactory / EmbeddingClientService 同一角色：从配置服务拿解密后的凭据，
 * 屏蔽供应商端点差异，下游（posts 的封面服务）只拿图片字节，不接触 apiKey。
 *
 * 与配置服务里 testModel 的分工：那边是诊断动作（上游失败也回 200 + ok=false），
 * 这里是业务动作——失败必须抛 502，让编辑器建议卡走错误分支。
 */

/** 生图比对话慢得多（排队 + 渲染），与 testModel 同口径 */
const GENERATE_TIMEOUT_MS = 120_000;
/** 图片转存下载超时：CDN 拉一张图不该超过这个数 */
const DOWNLOAD_TIMEOUT_MS = 60_000;
/** JSON 响应上限：只要 URL 形态时很小；b64_json 兜底形态一张 2048 方图约几 MB */
const MAX_RESPONSE_BYTES = 8_000_000;
/** 下载图片上限：与 ImagesService.MAX_FILE_BYTES 对齐，超了转存也进不去 */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_ERROR_MESSAGE_CHARS = 200;

/** H3 的 OpenAI 兼容端点只支持方形尺寸，16:9 由封面服务下载后居中裁切 */
const H3_SQUARE_SIZE = '2048x2048';

export type GeneratedImage = {
  buffer: Buffer;
  mime: string;
  model: { id: string; displayName: string; provider: string };
};

@Injectable()
export class ImageGenClientService {
  private readonly logger = new Logger(ImageGenClientService.name);

  constructor(private readonly configs: ImageGenModelConfigService) {}

  /**
   * 按提示词生成一张图并返回字节。
   *
   * - 未配置文生图模型（或 Key 无法解密）：503，引导去设置页；
   * - 上游失败 / 超时 / 响应无图 / 转存下载失败：502，带上游原因摘要；
   * - MiniMax 回的是约 24h 失效的临时 URL，这里立即下载成字节，
   *   调用方负责转存图片库，绝不把临时链接当持久地址往外传。
   */
  async generate(
    userId: string,
    input: { prompt: string; aspectRatio: '16:9' | '1:1' },
  ): Promise<GeneratedImage> {
    const credential = await this.configs.resolveForUse(userId);
    if (!credential) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: ErrorCode.AGENT_MODEL_UNAVAILABLE,
        message: '还没有配文生图模型，去「设置 → AI 模型 → 文生图」添加 MiniMax 模型就能用',
      });
    }

    const model = {
      id: credential.configId,
      displayName: credential.displayName,
      provider: 'minimax',
    };

    const isH3 = isMiniMaxH3ModelId(credential.modelId);
    const path = isH3 ? '/images/generations' : '/image_generation';
    const body = isH3
      ? {
          model: credential.modelId,
          prompt: input.prompt,
          size: H3_SQUARE_SIZE,
          n: 1,
          response_format: 'url',
        }
      : {
          model: credential.modelId,
          prompt: input.prompt,
          aspect_ratio: input.aspectRatio,
          n: 1,
          response_format: 'url',
          // 官方提示词自动优化；H3 端点不认识该参数，不能带
          prompt_optimizer: true,
        };

    let response: Response;
    try {
      response = await fetch(`${credential.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${credential.apiKey}`,
        },
        body: JSON.stringify(body),
        // 禁止跟随重定向：301 跳到内网地址会绕过保存时的 SSRF 校验
        redirect: 'error',
        signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
      });
    } catch {
      throw this.upstreamError('无法连接生图服务或请求超时（生图可能需要较长时间）');
    }

    let text: string;
    try {
      text = await response.text();
    } catch {
      throw this.upstreamError('读取生图响应超时');
    }
    if (text.length > MAX_RESPONSE_BYTES) {
      throw this.upstreamError('生图服务返回的响应过大');
    }
    if (!response.ok) {
      throw this.upstreamError(
        `生图服务返回 ${response.status}：${summarizeUpstreamError(text, MAX_ERROR_MESSAGE_CHARS)}`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw this.upstreamError('生图服务返回的不是 JSON');
    }
    if (!isRecord(parsed)) {
      throw this.upstreamError('生图服务返回的响应结构不符合预期');
    }

    // MiniMax 原生端点：HTTP 200 也可能带业务错误（如 1008 余额不足）
    const baseResp = isRecord(parsed.base_resp) ? parsed.base_resp : null;
    if (baseResp && typeof baseResp.status_code === 'number' && baseResp.status_code !== 0) {
      const reason =
        typeof baseResp.status_msg === 'string' && baseResp.status_msg.trim()
          ? baseResp.status_msg.trim()
          : `错误码 ${baseResp.status_code}`;
      throw this.upstreamError(`生图服务返回错误：${reason}`);
    }

    const generated = extractGeneratedImage(parsed);
    if (!generated) {
      throw this.upstreamError('生图服务返回的响应里没有图片数据');
    }

    const buffer = generated.imageUrl
      ? await this.download(generated.imageUrl)
      : Buffer.from(generated.b64!, 'base64');
    if (buffer.byteLength === 0) {
      throw this.upstreamError('生图服务返回的图片内容为空');
    }
    if (buffer.byteLength > MAX_IMAGE_BYTES) {
      throw this.upstreamError('生成的图片超过 10MB，无法存入图片库');
    }

    return { buffer, mime: 'image/jpeg', model };
  }

  /**
   * 把上游临时 URL 下载成字节。
   *
   * URL 来自上游响应而非用户输入，但同样按不可信处理：
   * 只允许 http(s)、挡内网地址（与保存 baseUrl 同一开关）、禁重定向、限时限量。
   */
  private async download(imageUrl: string): Promise<Buffer> {
    let url: URL;
    try {
      url = new URL(imageUrl);
    } catch {
      throw this.upstreamError('生图服务返回的图片地址无效');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw this.upstreamError('生图服务返回的图片地址协议不受支持');
    }
    if (!this.allowPrivateBaseUrl() && isPrivateLlmBaseUrl(url.toString())) {
      this.logger.warn(`生图服务返回了内网图片地址，已拒绝下载：${url.host}`);
      throw this.upstreamError('生图服务返回的图片地址不受信任');
    }

    let response: Response;
    try {
      response = await fetch(url.toString(), {
        redirect: 'error',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
    } catch {
      throw this.upstreamError('下载生成的图片失败或超时');
    }
    if (!response.ok) {
      throw this.upstreamError(`下载生成的图片失败（${response.status}）`);
    }

    let buffer: Buffer;
    try {
      buffer = Buffer.from(await response.arrayBuffer());
    } catch {
      throw this.upstreamError('读取生成的图片超时');
    }
    return buffer;
  }

  private allowPrivateBaseUrl(): boolean {
    const raw = process.env.LLM_ALLOW_PRIVATE_BASE_URL?.trim().toLowerCase();
    return raw === 'true' || raw === '1' || raw === 'yes';
  }

  private upstreamError(message: string): BadGatewayException {
    return new BadGatewayException({
      statusCode: 502,
      code: ErrorCode.LLM_UPSTREAM_ERROR,
      message,
    });
  }
}