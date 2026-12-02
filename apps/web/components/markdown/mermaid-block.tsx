"use client";

import * as React from "react";
import {
  Maximize2Icon,
  RotateCcwIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { readDomTheme } from "@/lib/theme";

/**
 * ```mermaid 代码块的客户端渲染器。
 *
 * - 由 lib/rehype-mermaid-block.ts 把代码块转成 <mermaid-block> 节点后，
 *   经 components 表映射到这里，源码通过唯一 text 子节点传入；
 * - mermaid 体积很大，用动态 import 按需加载（页面上没有图就不进 bundle 执行）；
 * - 主题跟随 DOM 上的 .dark（与 lib/theme.ts 的「DOM 是唯一事实来源」约定一致），
 *   用 MutationObserver 订阅 <html> 变化后重渲染；
 * - 解析失败 / 加载中回退为源码展示，SSR 首帧同样是源码，无水合错位；
 * - 渲染成功后整图可点击，打开全屏 Dialog：支持缩放（50%–300%）与拖拽平移。
 */

type MermaidApi = (typeof import("mermaid"))["default"];

let mermaidLoader: Promise<MermaidApi> | null = null;

function loadMermaid(): Promise<MermaidApi> {
  mermaidLoader ??= import("mermaid").then((mod) => mod.default);
  return mermaidLoader;
}

/** mermaid.render 要求全文档唯一 id；模块级自增即可，无需参与 React 状态 */
let renderSeq = 0;

const ZOOM_MIN = 50;
const ZOOM_MAX = 300;
const ZOOM_STEP = 25;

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
  const [open, setOpen] = React.useState(false);
  const [zoom, setZoom] = React.useState(100);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);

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

  /* ------------------------------ 全屏预览 ------------------------------ */

  function changeOpen(next: boolean) {
    setOpen(next);
    // 每次打开都回到 100%，避免上次放大的比例残留
    if (next) setZoom(100);
  }

  function clampZoom(value: number) {
    return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
  }

  // 拖拽平移：只在鼠标下接管，触摸交给原生滚动
  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      left: el.scrollLeft,
      top: el.scrollTop,
    };
    el.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    const el = scrollRef.current;
    const start = dragRef.current;
    if (!el || !start) return;
    el.scrollLeft = start.left - (event.clientX - start.x);
    el.scrollTop = start.top - (event.clientY - start.y);
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    const el = scrollRef.current;
    if (el?.hasPointerCapture(event.pointerId)) {
      el.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  }

  if (svg && !failed) {
    return (
      <>
        <div className="mermaid-figure">
          <button
            type="button"
            className="mermaid-trigger"
            aria-label="放大查看该 Mermaid 图表"
            aria-haspopup="dialog"
            onClick={() => changeOpen(true)}
          >
            <div
              className="mermaid-diagram"
              role="img"
              aria-label="Mermaid 图表"
              // securityLevel: strict 下 mermaid 已对输出做净化
              dangerouslySetInnerHTML={{ __html: svg }}
            />
            <span className="mermaid-zoom-hint" aria-hidden>
              <Maximize2Icon className="size-3.5" />
              <span className="hidden sm:inline">查看大图</span>
            </span>
          </button>
        </div>

        <Dialog open={open} onOpenChange={changeOpen}>
          <DialogContent
            showCloseButton={false}
            className="mermaid-fullscreen flex h-[90vh] w-[96vw] max-w-none flex-col gap-0 p-0 sm:max-w-none"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 sm:px-4">
              <DialogTitle className="font-heading text-sm">Mermaid 图表</DialogTitle>
              <DialogDescription className="sr-only">
                全屏查看 Mermaid 图表。可使用缩放按钮调整大小，放大后按住鼠标拖拽可平移。
              </DialogDescription>
              <div className="flex items-center gap-1">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="缩小"
                  disabled={zoom <= ZOOM_MIN}
                  onClick={() => setZoom((value) => clampZoom(value - ZOOM_STEP))}
                >
                  <ZoomOutIcon />
                </Button>
                <span
                  className="w-12 text-center text-xs tabular-nums text-muted-foreground"
                  aria-live="polite"
                >
                  {zoom}%
                </span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="放大"
                  disabled={zoom >= ZOOM_MAX}
                  onClick={() => setZoom((value) => clampZoom(value + ZOOM_STEP))}
                >
                  <ZoomInIcon />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="恢复 100%"
                  onClick={() => setZoom(100)}
                >
                  <RotateCcwIcon />
                </Button>
                <DialogClose asChild>
                  <Button size="icon-sm" variant="ghost" aria-label="关闭预览">
                    <XIcon />
                  </Button>
                </DialogClose>
              </div>
            </div>

            <div
              ref={scrollRef}
              className="mermaid-zoom-scroll flex-1 overflow-auto p-4"
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <div style={{ width: `${zoom}%` }} className="mx-auto">
                <div dangerouslySetInnerHTML={{ __html: svg }} />
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </>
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