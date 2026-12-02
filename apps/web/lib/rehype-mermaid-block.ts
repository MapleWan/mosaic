import type { Element, ElementContent, Root, RootContent } from "hast";

/**
 * 把 ```mermaid 代码块转成 <mermaid-block> 自定义节点。
 *
 * 必须排在 rehype-pretty-code 之前：否则 mermaid 源码会被 shiki 当普通代码
 * 高亮拆成 span，客户端就拿不到原文了。转换后源码放在唯一 text 子节点里，
 * 由 components["mermaid-block"]（MermaidBlock 客户端组件）接管渲染，
 * 阅读页 RSC 与客户端预览共用同一插件。
 */

type TreeNode = RootContent | ElementContent;

function isElement(node: TreeNode): node is Element {
  return node.type === "element";
}

/** 递归收集元素内的纯文本（此时还没被 shiki 改写，code 下只有 text） */
function textContent(node: TreeNode): string {
  if (node.type === "text") return node.value;
  if ("children" in node) return node.children.map(textContent).join("");
  return "";
}

/** pre 的唯一子元素是 code.language-mermaid 时命中 */
function asMermaidCode(node: TreeNode): Element | null {
  if (!isElement(node) || node.tagName !== "pre" || node.children.length !== 1) {
    return null;
  }
  const code = node.children[0];
  if (!isElement(code) || code.tagName !== "code") return null;
  const className = code.properties?.className;
  const classes = Array.isArray(className) ? className : [];
  return classes.includes("language-mermaid") ? code : null;
}

function visit(node: TreeNode): void {
  if (!("children" in node)) return;

  const code = asMermaidCode(node);
  if (code) {
    const source = textContent(code).replace(/\n$/, "");
    // 原地改写 pre 节点：react-markdown 会按 tagName 查 components 表
    (node as Element).tagName = "mermaid-block";
    (node as Element).properties = {};
    (node as Element).children = [{ type: "text", value: source }];
    return;
  }

  for (const child of node.children) visit(child);
}

export function rehypeMermaidBlock() {
  return (tree: Root) => {
    for (const child of tree.children) visit(child);
  };
}