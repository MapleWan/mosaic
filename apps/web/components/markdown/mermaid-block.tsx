"use client";

import * as React from "react";

import { readDomTheme } from "@/lib/theme";

/**
 * ```mermaid 代码块的客户端渲染器。
 *
 * - 由 lib/rehype-mermaid-block.ts 把代码块转成 <mermaid-block> 节点后，
 *   经 components 表映射到这里，源码通过唯一 text 子节点传入；
 * - mermaid 体积很大，用动态 import 按需加载（页面上没有图就不进 bundle 执行）；
 * - 主题跟随 DOM 上的 .dark（与 lib/theme.ts 的「DOM 是唯一事实来源」约定一致），
 *   用 MutationObserver 订阅 <html> 变化后重渲染；
 * - 解析失败 / 加载中回退为源码展示，SSR 首帧同样是源码，无水合错位。
 */

type MermaidApi = (typeof import("mermaid"))["default"];

let mermaidLoader: Promise<MermaidApi> | null = null;

function loadMermaid(): Promise<MermaidApi> {
  mermaidLoader ??= import("mermaid").then((mod) => mod.default);
  return mermaidLoader;
}

/** mermaid.render 要求全文档唯一 id；模块级自增即可，无需参与 React 状态 */
let renderSeq = 0;

type MermaidBlockProps = {
  children?: React.ReactNode;
};

// react-markdown 的 Components 类型是 JSX.IntrinsicElements 的映射，
// 这里扩充自定义虚拟节点，让三处渲染器的 components 表能类型安全地注册它
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "mermaid-block": MermaidBlockProps;
    }
  }
}

export function MermaidBlock({ children }: MermaidBlockProps) {
  const source = (Array.isArray(children) ? children : [children])
    .filter((child): child is string => typeof child === "string")
    .join("");

  const [svg, setSvg] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!source.trim()) return;

    let cancelled = false;

    async function renderDiagram() {
      const id = `mermaid-diagram-${++renderSeq}`;
      try {
        const mermaid = await loadMermaid();
        if (cancelled) return;
        const { resolved } = readDomTheme();
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: resolved === "dark" ? "dark" : "default",
          fontFamily: "inherit",
        });
        const { svg: nextSvg } = await mermaid.render(id, source);
        if (!cancelled) {
          setSvg(nextSvg);
          setFailed(false);
        }
      } catch {
        if (!cancelled) setFailed(true);
        // mermaid 解析失败时可能把错误占位节点留在 body 里，清掉
        document.getElementById(`d${id}`)?.remove();
      }
    }

    renderDiagram();

    const observer = new MutationObserver(() => {
      renderDiagram();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [source]);

  if (svg && !failed) {
    return (
      <div
        className="mermaid-diagram"
        role="img"
        aria-label="Mermaid 图表"
        // securityLevel: strict 下 mermaid 已对输出做净化
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }

  return (
    <div className="mermaid-fallback">
      {failed && (
        <p className="mermaid-error" role="alert">
          Mermaid 图表解析失败，以下为源码：
        </p>
      )}
      <pre>
        <code>{source}</code>
      </pre>
    </div>
  );
}