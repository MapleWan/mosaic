import type { Element, ElementContent, Root, RootContent } from "hast";

/**
 * 归一化代码块的语言标注（只做大小写，不做任何猜测式识别）。
 *
 * shiki 的语言表与别名表全是小写：规范名 python / typescript / bash，
 * 别名 py / ts / js / sh / yml / md。而 Markdown 围栏里的语言名原样进入
 * `language-XXX` class——写成 ```Python、```TS 时 shiki 找不到语言，
 * 整块代码静默不着色，读起来就是「我标了语言却没亮」。
 *
 * 这里把语言名统一小写，让用户写什么大小写都能对上 shiki；
 * 没有语言标注的代码块依旧保持纯文本（defaultLang: plaintext）。
 *
 * 必须排在 rehype-pretty-code 之前（pretty-code 从 className 读语言），
 * 排在 rehypeMermaidBlock 之前（大写的 ```Mermaid 也能被识别成图表）。
 */

const LANGUAGE_CLASS = /^language-(.+)$/;

type TreeNode = RootContent | ElementContent;

function classList(node: Element): string[] {
  // hast 的 className 规定为字符串数组（remark-rehype 产出就是这个形状）
  const className = node.properties?.className;
  return Array.isArray(className) ? className : [];
}

function normalizeLanguage(node: Element): void {
  const classes = classList(node);
  let changed = false;

  const next = classes.map((item) => {
    const match = LANGUAGE_CLASS.exec(item);
    if (!match) return item;
    const lang = match[1].toLowerCase();
    if (lang === match[1]) return item;
    changed = true;
    return `language-${lang}`;
  });

  if (changed) {
    node.properties = { ...node.properties, className: next };
  }
}

function visit(node: TreeNode): void {
  if (node.type === "element" && node.tagName === "code") {
    normalizeLanguage(node);
  }

  if ("children" in node) {
    for (const child of node.children) visit(child);
  }
}

export function rehypeNormalizeCodeLang() {
  return (tree: Root) => {
    for (const child of tree.children) visit(child);
  };
}
