/**
 * Markdown 目录与阅读时长。
 *
 * id 必须与阅读页的 rehype-slug 一致（两者都基于 github-slugger），
 * 所以这里也用 github-slugger，且按出现顺序喂标题。
 */
import GithubSlugger from "github-slugger";

export type TocItem = {
  /** 与 rehype-slug 生成的 heading id 一致 */
  id: string;
  /** 去掉行内 Markdown 标记后的纯文本 */
  text: string;
  /** 1–6 */
  depth: number;
};

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const ATX_HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;

/** 去掉标题里的行内标记：图片 / 链接 / 强调 / 行内代码 / HTML */
function stripInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 扫描 Markdown 标题，跳过代码围栏内部的内容（否则代码里的 `# 注释` 会变成目录）。
 */
export function extractToc(markdown: string, offsets?: number[]): TocItem[] {
  if (!markdown) return [];

  const slugger = new GithubSlugger();
  const items: TocItem[] = [];

  let fenceChar: string | null = null;
  let fenceLength = 0;

  let offset = 0;
  for (const line of markdown.split(/\r?\n/)) {
    const start = offset;
    offset += line.length + 1;
    const fenceMatch = line.match(FENCE);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (fenceChar === null) {
        fenceChar = marker[0];
        fenceLength = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLength) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }

    if (fenceChar !== null) continue;

    const heading = line.match(ATX_HEADING);
    if (!heading) continue;

    const depth = heading[1].length;
    const text = stripInline(heading[2]);
    if (!text) continue;

    offsets?.push(start);
    items.push({ id: slugger.slug(text), text, depth });
  }

  return items;
}

/** 估算中英混排正文的阅读时长（分钟）：中文 400 字/分钟，西文 220 词/分钟 */
export function readingTime(markdown: string): number {
  if (!markdown) return 1;

  // 去掉代码围栏内容，代码不计入阅读时长
  const prose = markdown
    .replace(/^\s{0,3}(`{3,}|~{3,})[\s\S]*?^\s{0,3}\1\s*$/gm, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ");

  const cjkCount = (prose.match(/[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? [])
    .length;
  const latinWords = (prose.replace(/[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ").match(/[A-Za-z0-9][A-Za-z0-9'’._-]*/g) ?? [])
    .length;

  const minutes = cjkCount / 400 + latinWords / 220;
  return Math.max(1, Math.ceil(minutes));
}
