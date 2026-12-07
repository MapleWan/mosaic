import type { Element, ElementContent, Root, RootContent } from "hast";

/**
 * 把正文里残留的换行标签 <br> / <br/> / </br> 归一成真正的换行。
 *
 * 背景：react-markdown 默认不渲染原始 HTML（没有接 rehype-raw），正文里的
 * 这些标签会被当作字面文本显示出来 —— 常见于从 Word / 网页 / 其它编辑器导入
 * 的内容，尤其是不规范但很常见的 </br>。
 *
 * 做法：只针对无害的换行标签，把 hast 的 raw 节点原地替换成真正的 <br> 元素；
 * 其它原始 HTML 一律不动，也不引入 rehype-raw，避免任意 HTML 注入（XSS）。
 *
 * 注意：代码块里的 <br> 是 pre>code 下的纯文本（不是 raw 节点），不受影响。
 * 与 rehype-pretty-code / rehype-slug 互不干涉，放在 mermaid 之后即可。
 */

const BR_RE = /^<\/?br(\s[^>]*)?\/?>$/i;

type Container = { children: Array<RootContent | ElementContent> };

function normalizeChildren(node: Container): void {
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    if (child && child.type === "raw" && BR_RE.test(child.value.trim())) {
      const br: Element = { type: "element", tagName: "br", properties: {}, children: [] };
      node.children[i] = br;
      continue;
    }
    if (child && "children" in child) {
      normalizeChildren(child as Container);
    }
  }
}

export function rehypeNormalizeBreaks() {
  return (tree: Root): void => {
    normalizeChildren(tree);
  };
}
