import { HumanMessage, type BaseMessage } from '@langchain/core/messages';

/**
 * 上下文裁剪。
 *
 * 只在「安全边界」处切：一条 AIMessage 带 tool_calls 时，紧随其后的 ToolMessage 必须与它同生共死，
 * 否则 OpenAI 兼容端点会直接 400（tool message 找不到对应的调用）。所以从后往前攒到预算内之后，
 * 再往前推到最近一条 HumanMessage 作为起点。
 *
 * 推不出安全边界时宁可整段发过去：多花 token 是可修复的成本，请求被上游拒绝是故障。
 */
export function trimMessages(messages: BaseMessage[], maxChars: number): BaseMessage[] {
  if (messages.length === 0) {
    return messages;
  }
  const sizes = messages.map(measure);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= maxChars) {
    return messages;
  }

  let start = messages.length - 1;
  let kept = sizes[start] ?? 0;
  while (start > 0 && kept + (sizes[start - 1] ?? 0) <= maxChars) {
    start -= 1;
    kept += sizes[start] ?? 0;
  }

  // 往前推到一条用户消息，保证不从 tool 调用组中间切开
  while (start < messages.length - 1 && roleOf(messages[start]) !== 'human') {
    start += 1;
  }
  if (roleOf(messages[start]) !== 'human') {
    // 整段里没有可切的安全边界（例如全是工具往返），保持原样
    return messages;
  }
  return messages.slice(start);
}

function roleOf(message: BaseMessage | undefined): string | null {
  return message?.getType?.() ?? null;
}

/**
 * 图片块的固定字符成本。
 *
 * 视觉 token 近似按张计，与 base64 长度无关：若按 data URL 全额计入（压缩后仍有几十上百 KB），
 * 带图消息一条就撞穿 maxContextChars，被整条挤出窗口 —— 下一轮模型就「忘了」图片。
 * 1_200 约是一张中等分辨率图的视觉 token 量级，给文本预算留出余地。
 */
const IMAGE_CHAR_COST = 1_200;

/** 历史携带的图片上限：保最新几张，更早的降级成文字占位，防止请求体与视觉 token 随轮次无限膨胀 */
export const HISTORY_IMAGE_LIMIT = 3;

const IMAGE_OMITTED_NOTE = '[这里曾附有一张图片，因上下文限制已省略]';

/**
 * 限制历史里的图片数量：从后往前保最新 maxImages 张，更早的图片块换成文字占位。
 *
 * 只改内容不改消息身份：返回新数组，被改的消息重建为 HumanMessage（本系统里只有 intake
 * 会把图片写进 HumanMessage），原消息不动 —— state 里的历史不能被裁剪逻辑悄悄改写。
 * maxImages 传 0 即「全部去图」：路由模型只需要文字就能判断交给谁，不必为像素花视觉 token。
 */
export function limitHistoryImages(messages: BaseMessage[], maxImages: number): BaseMessage[] {
  let remaining = maxImages;
  const result = [...messages];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message.getType() !== 'human' || !Array.isArray(message.content)) {
      continue;
    }
    let changed = false;
    const content = message.content.map((part) => {
      if (!isImageBlock(part)) {
        return part;
      }
      if (remaining > 0) {
        remaining -= 1;
        return part;
      }
      changed = true;
      return { type: 'text', text: IMAGE_OMITTED_NOTE };
    });
    if (changed) {
      result[i] = new HumanMessage({ content });
    }
  }
  return result;
}

function isImageBlock(part: unknown): boolean {
  if (typeof part !== 'object' || part === null) {
    return false;
  }
  const type = (part as { type?: unknown }).type;
  return type === 'image_url' || type === 'image';
}

function measure(message: BaseMessage): number {
  const toolCalls = (message as { tool_calls?: unknown[] }).tool_calls;
  return contentSize(message.content) + (toolCalls ? JSON.stringify(toolCalls).length : 0);
}

/** 图片块按固定成本计，文本块按实际长度计：预算要反映模型真实开销，而不是传输体积 */
function contentSize(content: unknown): number {
  if (typeof content === 'string') {
    return content.length;
  }
  if (!Array.isArray(content)) {
    return JSON.stringify(content ?? '').length;
  }
  let total = 0;
  for (const part of content) {
    if (typeof part === 'string') {
      total += part.length;
    } else if (isImageBlock(part)) {
      total += IMAGE_CHAR_COST;
    } else {
      total += JSON.stringify(part).length;
    }
  }
  return total;
}
