"use client";

import * as React from "react";
import {
  ArrowLeftRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ListTreeIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import type { TocItem } from "@/lib/toc";

/** 滚动监听：取最后一个越过阅读线的标题作为"当前章节" */
function useActiveHeading(items: TocItem[]): string {
  const [active, setActive] = React.useState<string>("");

  React.useEffect(() => {
    if (items.length === 0) return;

    const headings = items
      .map((item) => document.getElementById(item.id))
      .filter((node): node is HTMLElement => node !== null);
    if (headings.length === 0) return;

    let frame = 0;

    const update = () => {
      frame = 0;
      const line = 112;
      let current = headings[0].id;
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top - line <= 0) {
          current = heading.id;
        } else {
          break;
        }
      }
      setActive(current);
    };

    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [items]);

  return active;
}

/** 阅读进度：页面滚动百分比（0–1），用于目录顶部的进度条 */
function useReadingProgress(): number {
  const [progress, setProgress] = React.useState(0);

  React.useEffect(() => {
    let frame = 0;

    const update = () => {
      frame = 0;
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      setProgress(scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0);
    };

    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return progress;
}

function TocLinks({
  items,
  active,
  className,
}: {
  items: TocItem[];
  active: string;
  className?: string;
}) {
  return (
    <ol className={cn("flex flex-col gap-0.5", className)}>
      {items.map((item) => {
        const isActive = item.id === active;
        return (
          <li key={item.id} style={{ paddingInlineStart: `${Math.max(0, item.depth - 2) * 0.75}rem` }}>
            <a
              href={`#${item.id}`}
              aria-current={isActive ? "location" : undefined}
              className={cn(
                "block truncate rounded-md border-s-2 py-1 ps-3 text-[0.82rem] leading-snug",
                "transition-[color,background-color,border-color,padding-inline-start] duration-[var(--motion-quick)] ease-[var(--ease-maple)] motion-reduce:transition-none",
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                isActive
                  ? "border-primary bg-accent/70 font-medium text-accent-foreground"
                  : "border-transparent text-muted-foreground hover:border-border hover:bg-accent/40 hover:ps-3.5 hover:text-foreground",
              )}
            >
              {item.text}
            </a>
          </li>
        );
      })}
    </ol>
  );
}

type TocProps = {
  items: TocItem[];
  className?: string;
  /** 侧栏标题文案 */
  title?: string;
};

type TocSide = "left" | "right";

type TocPref = {
  side: TocSide;
  collapsed: boolean;
};

const TOC_PREF_KEY = "mosaic:toc-pref";
const DEFAULT_TOC_PREF: TocPref = { side: "right", collapsed: false };

function readTocPref(): TocPref {
  if (typeof window === "undefined") return DEFAULT_TOC_PREF;
  try {
    const raw = window.localStorage.getItem(TOC_PREF_KEY);
    if (!raw) return DEFAULT_TOC_PREF;
    const parsed = JSON.parse(raw) as Partial<TocPref>;
    return {
      side: parsed.side === "left" ? "left" : "right",
      collapsed: parsed.collapsed === true,
    };
  } catch {
    return DEFAULT_TOC_PREF;
  }
}

/**
 * 桌面端：悬浮目录卡。
 *
 * - fixed 悬浮在视口一侧，不占正文列；标题行提供「左右换边」与「隐藏目录」两个按钮；
 * - 隐藏后缩成一枚贴边的「目录」胶囊按钮，点一下重新展开；
 * - 左右与折叠偏好存入 localStorage，下次打开沿用；
 * - 正文容器在 xl 下预留了侧边距（见文章页），两边切换都不会压到正文。
 */
export function FloatingToc({ items, className, title = "本页目录" }: TocProps) {
  const active = useActiveHeading(items);
  const progress = useReadingProgress();
  const [pref, setPref] = React.useState<TocPref>(DEFAULT_TOC_PREF);
  const [hydrated, setHydrated] = React.useState(false);

  // 首帧先用默认值渲染，水合后再读本地偏好，避免 SSR/CSR 不一致
  React.useEffect(() => {
    setPref(readTocPref());
    setHydrated(true);
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(TOC_PREF_KEY, JSON.stringify(pref));
    } catch {
      /* 隐私模式禁用存储时忽略，不影响本次使用 */
    }
  }, [pref, hydrated]);

  if (items.length === 0) return null;

  const collapsed = pref.collapsed;
  const hideX = pref.side === "left" ? "-1rem" : "1rem";

  return (
    /* 面板与折叠胶囊同时挂载，靠 translate + scale + opacity 过渡做移入移出；
       收起时胶囊从边缘滑入并亮起光晕，展开时反过来。 */
    <div
      className={cn(
        "pointer-events-none fixed top-1/2 z-40 hidden -translate-y-1/2 xl:block",
        pref.side === "left" ? "left-4" : "right-4",
        className,
      )}
      style={{ "--toc-hide-x": hideX } as React.CSSProperties}
    >
      <nav
        aria-label={title}
        aria-hidden={collapsed || undefined}
        inert={collapsed || undefined}
        /* toc-panel 自带通透玻璃底 + 模糊 + 阴影，
           这里不能再叠 bg-* 与 shadow-*：utilities 层会盖掉 components 层的玻璃配方。 */
        className={cn(
          "toc-panel toc-float-panel relative w-56 p-3",
          pref.side === "left" ? "origin-left" : "origin-right",
          /* 移入时往内浮一档并轻微放大，配合 CSS 里的边缘光晕；移出反向过渡 */
          pref.side === "left" ? "hover:translate-x-1" : "hover:-translate-x-1",
          "hover:scale-[1.015]",
          "transition-[opacity,translate,scale,filter,box-shadow,border-color,background-color] duration-[var(--motion-standard)] ease-[var(--ease-maple)] motion-reduce:transition-none",
          "active:scale-[0.992]",
          collapsed
            ? "pointer-events-none translate-x-[var(--toc-hide-x)] scale-95 opacity-0 blur-[2px]"
            : "pointer-events-auto translate-x-0 scale-100 opacity-100 blur-0",
        )}
      >
        <div className="mb-2 flex items-center gap-1">
          <p className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-[0.65rem] tracking-[0.22em] text-muted-foreground uppercase">
            <ListTreeIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{title}</span>
          </p>
          <button
            type="button"
            onClick={() =>
              setPref((cur) => ({ ...cur, side: cur.side === "left" ? "right" : "left" }))
            }
            aria-label={pref.side === "left" ? "移到右侧" : "移到左侧"}
            title={pref.side === "left" ? "移到右侧" : "移到左侧"}
            className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ArrowLeftRightIcon className="size-3.5" aria-hidden />
          </button>
        </div>

        {/* 阅读进度：一条贴在标题下方的细线 */}
        <div className="mb-3 h-px w-full overflow-hidden rounded-full bg-border/60">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-150 ease-[var(--ease-maple)]"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>

        <div className="toc-scroll max-h-[min(60vh,26rem)] overflow-y-auto pe-1">
          <TocLinks items={items} active={active} />
        </div>

        {/* 折叠按钮骑在面板外侧边框上：一半压在面板上、一半探出去，点它往对应边收 */}
        <button
          type="button"
          onClick={() => setPref((cur) => ({ ...cur, collapsed: true }))}
          aria-label="隐藏目录"
          title="隐藏目录"
          className={cn(
            "toc-float-pill absolute top-1/2 grid size-7 -translate-y-1/2 place-items-center text-muted-foreground",
            pref.side === "left" ? "left-0 -translate-x-1/2" : "right-0 translate-x-1/2",
            "transition-[scale,box-shadow,color,border-color] duration-[var(--motion-standard)] ease-[var(--ease-maple)] motion-reduce:transition-none",
            "hover:scale-110 hover:text-foreground",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          )}
        >
          {pref.side === "left" ? (
            <ChevronLeftIcon className="size-3.5" aria-hidden />
          ) : (
            <ChevronRightIcon className="size-3.5" aria-hidden />
          )}
        </button>
      </nav>

      {/* 收起后的胶囊贴着视口左右边框，只保留向内一侧的圆角，像从屏边探出的小标签 */}
      <button
        type="button"
        onClick={() => setPref((cur) => ({ ...cur, collapsed: false }))}
        aria-label="展开目录"
        aria-hidden={!collapsed || undefined}
        tabIndex={collapsed ? 0 : -1}
        title="展开目录"
        className={cn(
          "toc-float-pill absolute top-1/2 flex -translate-y-1/2 items-center gap-1.5 py-2 text-xs font-medium text-foreground/85",
          pref.side === "left"
            ? "left-[-1rem] rounded-e-full rounded-s-none border-s-0 ps-2.5 pe-3.5"
            : "right-[-1rem] rounded-s-full rounded-e-none border-e-0 ps-3.5 pe-2.5",
          /* 鼠标移入时从屏边往内探出一小步 + 放大，光晕在 CSS :hover 里扩散；移出收回 */
          pref.side === "left" ? "hover:translate-x-1" : "hover:-translate-x-1",
          "hover:scale-105",
          "active:scale-95",
          "transition-[opacity,translate,scale,box-shadow,border-color] duration-[var(--motion-standard)] ease-[var(--ease-maple)] motion-reduce:transition-none",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          collapsed
            ? "pointer-events-auto translate-x-0 scale-100 opacity-100"
            : "pointer-events-none translate-x-[var(--toc-hide-x)] scale-90 opacity-0",
        )}
      >
        <ListTreeIcon className="size-4 text-primary" aria-hidden />
        <span>目录</span>
        <span className="font-mono text-[0.65rem] text-muted-foreground">{items.length}</span>
      </button>
    </div>
  );
}

/** 移动端：折叠到正文顶部的 details，不占侧栏 */
export function TocMobile({ items, className }: { items: TocItem[]; className?: string }) {
  const active = useActiveHeading(items);

  if (items.length === 0) return null;

  return (
    <details className={cn("glass-panel bg-card/55 px-4 py-3", className)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <span className="flex items-center gap-2">
          <ListTreeIcon aria-hidden className="size-4 text-muted-foreground" />
          目录
          <span className="font-mono text-[0.7rem] text-muted-foreground">{items.length} 节</span>
        </span>
        <span aria-hidden className="text-xs text-muted-foreground">
          展开 / 收起
        </span>
      </summary>
      <div className="mt-2 border-t border-border/60 pt-2">
        <TocLinks items={items} active={active} />
      </div>
    </details>
  );
}
