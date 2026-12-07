"use client";

import * as React from "react";
import { CheckIcon, CopyIcon } from "lucide-react";

/**
 * 代码块容器：在 rehype-pretty-code 产出的 <pre> 外包一层，右上角加复制按钮。
 *
 * - 阅读页是 RSC，这里作为客户端组件挂进 react-markdown 的 components.pre；
 *   pretty-code 给 <pre> 的 data-language / data-theme / tabindex / style 等
 *   属性会原样透传到内层 <pre>，样式（globals.css 第 8 节）不受影响；
 * - 复制内容取 <pre> 的 innerText（每行是 grid 行，innerText 保留换行），
 *   按钮是 <pre> 的兄弟节点，不会被算进复制文本；
 * - mermaid 块走的是自定义 <mermaid-block> 节点，不产生 <pre>，故不受影响。
 */
type CodeBlockProps = React.ComponentPropsWithoutRef<"pre"> & { node?: unknown };

export function CodeBlock({ children, node: _node, ...preProps }: CodeBlockProps) {
  const preRef = React.useRef<HTMLPreElement>(null);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  async function handleCopy() {
    const text = preRef.current?.innerText ?? "";
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard 不可用（非安全上下文 / 权限被拒）时静默，不打扰阅读
    }
  }

  return (
    <div className="relative">
      <pre ref={preRef} {...preProps}>
        {children}
      </pre>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? "已复制到剪贴板" : "复制代码"}
        title={copied ? "已复制" : "复制代码"}
        className="absolute top-2.5 right-2.5 inline-flex size-8 items-center justify-center rounded-md border border-border/60 bg-card/80 text-muted-foreground backdrop-blur-sm transition-colors duration-[var(--motion-quick)] hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
      </button>
    </div>
  );
}
