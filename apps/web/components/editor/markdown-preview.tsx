"use client";

/**
 * 写作页预览：与阅读页（components/markdown/markdown-renderer.tsx）保持同一套渲染管线。
 *
 * 阅读页是 RSC，用 MarkdownAsync；这里是客户端，react-markdown 10.1 提供
 * MarkdownHooks（异步 rehype 插件 + fallback），因此可以把 rehype-pretty-code
 * 的双主题配置、heading slug、链接/图片/表格处理原样复用，预览与成稿样式一致。
 */
import { memo } from "react";
import Link from "next/link";
import { MarkdownHooks, type Components } from "react-markdown";
import rehypePrettyCode, { type Options as PrettyCodeOptions } from "rehype-pretty-code";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";

import { MermaidBlock } from "@/components/markdown/mermaid-block";
import { CodeBlock } from "@/components/markdown/code-block";
import { rehypeMermaidBlock } from "@/lib/rehype-mermaid-block";
import { rehypeNormalizeBreaks } from "@/lib/rehype-normalize-breaks";
import { rehypeNormalizeCodeLang } from "@/lib/rehype-normalize-code-lang";

const prettyCodeOptions: PrettyCodeOptions = {
  theme: {
    light: "github-light",
    dark: "github-dark",
  },
  keepBackground: false,
  defaultLang: "plaintext",
  bypassInlineCode: true,
};

function HeadingAnchor({ id }: { id?: string }) {
  if (!id) return null;
  return (
    <a href={`#${id}`} className="anchor" aria-label="链接到本节" tabIndex={-1}>
      #
    </a>
  );
}

const components: Components = {
  "mermaid-block": MermaidBlock,

  // 代码块：包一层带右上角复制按钮的容器（与阅读页一致）
  pre: CodeBlock,

  // node 是 hast 原始节点（对象），透传会渲染成 node="[object Object]" 脏属性，必须剔除
  a({ href, children, node: _node, ...props }) {
    const target = typeof href === "string" ? href : undefined;

    if (target && target.startsWith("/")) {
      return (
        <Link href={target} {...props}>
          {children}
        </Link>
      );
    }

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

  img({ src, alt, node: _node, ...props }) {
    if (typeof src !== "string" || src.length === 0) return null;
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={alt ?? ""}
        loading="lazy"
        decoding="async"
        className="h-auto max-w-full"
        {...props}
      />
    );
  },

  table({ children, node: _node, ...props }) {
    return (
      <table {...props} tabIndex={0} aria-label="数据表格，可横向滚动查看">
        {children}
      </table>
    );
  },

  h1({ id, children, node: _node, ...props }) {
    return (
      <h1 id={id} {...props}>
        <HeadingAnchor id={id} />
        {children}
      </h1>
    );
  },
  h2({ id, children, node: _node, ...props }) {
    return (
      <h2 id={id} {...props}>
        <HeadingAnchor id={id} />
        {children}
      </h2>
    );
  },
  h3({ id, children, node: _node, ...props }) {
    return (
      <h3 id={id} {...props}>
        <HeadingAnchor id={id} />
        {children}
      </h3>
    );
  },
  h4({ id, children, ...props }) {
    return (
      <h4 id={id} {...props}>
        <HeadingAnchor id={id} />
        {children}
      </h4>
    );
  },
};

type MarkdownPreviewProps = {
  content: string;
};

export const MarkdownPreview = memo(function MarkdownPreview({ content }: MarkdownPreviewProps) {
  if (!content.trim()) {
    return <p className="text-sm text-muted-foreground">正文还是空的，切回编辑开始写吧。</p>;
  }

  return (
    <div className="md-preview prose prose-maple min-w-0">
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
            <div className="h-4 w-5/6 rounded bg-muted" />
            <div className="h-28 w-full rounded-md bg-muted" />
            <div className="h-4 w-3/4 rounded bg-muted" />
          </div>
        }
      >
        {content}
      </MarkdownHooks>
    </div>
  );
});
