"use client";

import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { MermaidBlock } from "@/components/markdown/mermaid-block";
import { rehypeMermaidBlock } from "@/lib/rehype-mermaid-block";
import { cn } from "@/lib/utils";

type MarkdownPreviewProps = {
  content: string;
  className?: string;
  emptyHint?: string;
};

/**
 * 客户端实时预览。
 *
 * 正文页用的是异步 RSC 渲染器（带 shiki 高亮）；设置页需要随输入即时更新，
 * 这里用同步 react-markdown + remark-gfm 做轻量预览，样式复用 `prose-maple`。
 */
export function MarkdownPreview({
  content,
  className,
  emptyHint = "输入 Markdown，这里会实时预览。",
}: MarkdownPreviewProps) {
  if (!content.trim()) {
    return (
      <p className={cn("text-sm text-muted-foreground", className)}>{emptyHint}</p>
    );
  }

  return (
    <div className={cn("prose prose-maple min-w-0", className)}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeMermaidBlock]}
        components={{
          "mermaid-block": MermaidBlock,

          // node 是 hast 原始节点（对象），透传会渲染成 node="[object Object]" 脏属性，必须剔除
          a({ href, children, node: _node, ...props }) {
            const target = typeof href === "string" ? href : undefined;
            const external = Boolean(target && /^https?:/i.test(target));
            return (
              <a
                href={target}
                {...props}
                {...(external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
              >
                {children}
              </a>
            );
          },
          img({ src, alt }) {
            if (typeof src !== "string" || src.length === 0) return null;
            // eslint-disable-next-line @next/next/no-img-element
            return <img src={src} alt={alt ?? ""} loading="lazy" className="h-auto max-w-full" />;
          },
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}
