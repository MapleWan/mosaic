import Link from "next/link";
import { MarkdownAsync, type Components } from "react-markdown";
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
 * 正文渲染（服务端组件）。
 *
 * - react-markdown 10.1 的 MarkdownAsync 支持异步 rehype 插件，
 *   rehype-pretty-code 的 transformer 是 async 的，必须走 Async 版本；
 * - shiki 双主题输出 --shiki-light / --shiki-dark 变量，颜色由 globals.css 的
 *   `.prose-maple figure[data-rehype-pretty-code-figure]` 规则接管；
 * - rehype-slug 生成 heading id，与 lib/toc.ts 的 github-slugger 保持一致；
 * - rehypeMermaidBlock 必须排在 pretty-code 之前，把 ```mermaid 转成
 *   自定义节点交给客户端 MermaidBlock 渲染。
 */
const prettyCodeOptions: PrettyCodeOptions = {
  theme: {
    light: "github-light",
    dark: "github-dark",
  },
  // 背景交给主题 token（var(--muted)），不写死 shiki 的浅色底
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

  // 代码块：包一层带右上角复制按钮的容器（客户端组件）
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
  h4({ id, children, node: _node, ...props }) {
    return (
      <h4 id={id} {...props}>
        <HeadingAnchor id={id} />
        {children}
      </h4>
    );
  },
};

type MarkdownRendererProps = {
  content: string;
  className?: string;
  /** 是否套 prose 容器，默认开启；嵌入式短文本可关闭 */
  prose?: boolean;
};

export async function MarkdownRenderer({
  content,
  className,
  prose = true,
}: MarkdownRendererProps) {
  if (!content?.trim()) {
    return <p className="text-sm text-muted-foreground">（正文为空）</p>;
  }

  return (
    <div className={cn(prose && "prose prose-maple", "min-w-0", className)}>
      <MarkdownAsync
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[
          rehypeNormalizeCodeLang,
          rehypeMermaidBlock,
          rehypeNormalizeBreaks,
          rehypeSlug,
          [rehypePrettyCode, prettyCodeOptions],
        ]}
        components={components}
      >
        {content}
      </MarkdownAsync>
    </div>
  );
}
