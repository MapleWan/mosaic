import { BadGatewayException, Injectable } from '@nestjs/common';
import { ErrorCode, VectorIconSchema, type VectorIcon } from '@maple/shared';
import { ChatModelFactory } from '../llm/chat-model.factory.js';

const ICON_PROMPT = `为写作空间设计简洁醒目的 SVG 图标。画布 viewBox="0 0 32 32"。
只返回 JSON 数组，按绘制顺序包含 1 到 8 个实心 path，每项仅有 fill 和 d。
fill 必须为六位十六进制颜色（如 #347859），d 必须是合法的单行 SVG 路径（以 M 开始，最多 768 字符）。
使用有留白的彩色圆角底和高对比度主体，在 16px 下依然清晰。不要文字、描边、外链、XML 或解释。
示例格式：[{"fill":"#347859","d":"M2 28L16 4L30 28Z"}]`;

@Injectable()
export class SpaceIconService {
  constructor(private readonly models: ChatModelFactory) {}

  async generate(userId: string, prompt: string): Promise<VectorIcon> {
    const { model } = await this.models.create({ userId, streaming: false });
    let raw: string;
    try {
      const message = await model.invoke(
        [{ role: 'system', content: ICON_PROMPT }, { role: 'user', content: prompt }],
        { signal: AbortSignal.timeout(45_000) },
      );
      raw = message.text.trim();
    } catch {
      throw this.failure('模型请求失败，请稍后重试或更换对话模型');
    }

    try {
      if (raw.length > 10000) throw new Error();
      return VectorIconSchema.parse(JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gi, '')));
    } catch {
      throw this.failure('模型返回的图标格式有误，请重新生成');
    }
  }

  private failure(message: string) {
    return new BadGatewayException({ statusCode: 502, code: ErrorCode.LLM_UPSTREAM_ERROR, message });
  }
}
