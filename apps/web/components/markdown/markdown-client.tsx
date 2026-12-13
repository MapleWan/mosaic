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
 * 正文渲染（客户端组件），与 markdown-renderer.tsx 同一套管线。
 *
 * 阅读页那个是服务端异步组件，没法挂进客户端的流式气泡里；react-markdown 10.1 提供
 * MarkdownHooks（异步 rehype 插件 + fallback），因此客户端也能把 rehype-pretty-code 的
 * 双主题、heading slug、Mermaid 块、链接/图片处理原样复用 —— 智能体回复与成稿样式一致。
 * 写作页预览另有一份（components/editor/markdown-preview.tsx），多了一套锚点与表格
 * 无障碍处理，这里不并入，避免改动编辑器已有的渲染行为。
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

type MarkdownClientProps = {
  content: string;
  className?: string;
  emptyHint?: string;
};

export function MarkdownClient({
  content,
  className,
  emptyHint = "暂无内容",
}: MarkdownClientProps) {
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
