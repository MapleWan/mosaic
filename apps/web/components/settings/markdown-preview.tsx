"use client";

import { MarkdownHooks, type Components } from "react-markdown";
import rehypePrettyCode, { type Options as PrettyCodeOptions } from "rehype-pretty-code";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";

import { MermaidBlock } from "@/components/markdown/mermaid-block";
import { CodeBlock } from "@/components/markdown/code-block";
import { rehypeMermaidBlock } from "@/lib/rehype-mermaid-block";
import { rehypeNormalizeBreaks } from "@/lib/rehype-normalize-breaks";
import { rehypeNormalizeCodeLang } from "@/lib/rehype-normalize-code-lang";
import { cn } from "@/lib/utils";

/**
 * 设置页实时预览：与阅读页 / 写作页预览同一套渲染管线。
 *
 * 此前用同步 react-markdown 做轻量预览，代价是代码块没有 shiki 高亮。
 * rehype-pretty-code 的 transformer 是异步的，因此改用 react-markdown 10.1 的
 * MarkdownHooks（异步 rehype 插件 + fallback），让设置页预览也有代码高亮，
 * 并统一把 </br> 等残留换行标签归一成真正换行。样式复用 `prose-maple`。
 */
const prettyCodeOptions: PrettyCodeOptions = {
  theme: {
    light: "github-light",
    dark: "github-dark",
  },
  keepBackground: false,
  defaultLang: "plaintext",
  bypassInlineCode: true,
};

const components: Components = {
  "mermaid-block": MermaidBlock,

  // 代码块：包一层带右上角复制按钮的容器（与阅读页 / 写作预览一致）
  pre: CodeBlock,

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
  img({ src, alt, node: _node }) {
    if (typeof src !== "string" || src.length === 0) return null;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt ?? ""} loading="lazy" className="h-auto max-w-full" />;
  },
};

type MarkdownPreviewProps = {
  content: string;
  className?: string;
  emptyHint?: string;
};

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
      <MarkdownHooks
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[
          rehypeNormalizeCodeLang,
          rehypeMermaidBlock,
          rehypeNormalizeBreaks,
          rehypeSlug,
          [rehypePrettyCode, prettyCodeOptions],
        ]}
        components={components}
        fallback={
          <div aria-hidden className="space-y-3">
            <div className="h-4 w-2/3 rounded bg-muted" />
            <div className="h-4 w-full rounded bg-muted" />
            <div className="h-28 w-full rounded-md bg-muted" />
          </div>
        }
      >
        {content}
      </MarkdownHooks>
    </div>
  );
}
