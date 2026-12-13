import { AGENT_LIMITS } from "@maple/shared";

/**
 * 提问图片的前端预处理。
 *
 * 为什么要压：图片是以 data URL 内联发给模型的（图片库是私有的，外部端点抓不到），
 * 手机直出的 4MB 照片 base64 后接近 6MB，一次三张就会把请求体和 token 预算一起打穿。
 * 压到长边 1280、质量 0.82 之后，正常照片落在 150–500KB，模型也照样看得清。
 *
 * 用 canvas 而不是引第三方库：这里只需要「缩放 + 有损压缩」两件事，
 * 为它加一个依赖不划算，而且 canvas 是浏览器原生、零包体积。
 */
export const AGENT_IMAGE_MAX_EDGE = 1280;
/** 压缩阶梯：先按理想质量试，超预算就逐级降质量，再不行缩边 */
const QUALITY_STEPS = [0.82, 0.7, 0.58] as const;
const EDGE_STEPS = [1280, 1024, 800] as const;

export type DraftImage = {
  /** data URL：既用于预览，也直接作为模型输入 */
  dataUrl: string;
  width: number;
  height: number;
  name?: string;
};

export class AgentImageError extends Error {}

/** 解码：优先 createImageBitmap（快、不吃 DOM），老浏览器回落到 <img> */
async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height };
    } catch {
      // 落到 <img> 那条路
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new AgentImageError("这张图片读不出来，换一张试试"));
      image.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function paint(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new AgentImageError("这个浏览器不支持处理图片");
  // 转有损格式时透明区会变黑，先铺白底；webp 也一并铺，避免半透明叠在深色气泡上发灰
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

/**
 * File → 压缩后的 data URL。
 *
 * 结果长度按 `AGENT_LIMITS.maxAttachmentChars` 兜底：三级质量 + 三级边长都试过仍超标时
 * 直接报错，而不是把一个注定被服务端 400 的请求发出去。
 */
export async function compressAgentImage(file: File): Promise<DraftImage> {
  if (!file.type.startsWith("image/")) {
    throw new AgentImageError("只能发图片");
  }
  const source = await decode(file);
  const longest = Math.max(source.width, source.height);
  try {
    for (const edge of EDGE_STEPS) {
      const scale = Math.min(1, edge / longest);
      const width = Math.max(1, Math.round(source.width * scale));
      const height = Math.max(1, Math.round(source.height * scale));
      const canvas = paint(source.source, width, height);
      for (const quality of QUALITY_STEPS) {
        const dataUrl = canvas.toDataURL("image/webp", quality);
        // 个别浏览器不支持 webp 编码，会静默返回 png：此时改用 jpeg，体积可控
        const usable = dataUrl.startsWith("data:image/webp")
          ? dataUrl
          : canvas.toDataURL("image/jpeg", quality);
        if (usable.length <= AGENT_LIMITS.maxAttachmentChars) {
          return { dataUrl: usable, width, height, ...(file.name ? { name: file.name } : {}) };
        }
      }
    }
  } finally {
    if (typeof ImageBitmap !== "undefined" && source.source instanceof ImageBitmap) {
      source.source.close();
    }
  }
  throw new AgentImageError("这张图压到最小还是太大，换一张或先裁一下");
}

/** 从剪贴板 / 拖放 / 文件选择里挑出图片文件，按剩余名额截断 */
export function pickImageFiles(files: ArrayLike<File>, limit: number): File[] {
  if (limit <= 0) return [];
  return Array.from(files)
    .filter((file) => file.type.startsWith("image/"))
    .slice(0, limit);
}
