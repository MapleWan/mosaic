"use client";

import * as React from "react";
import { ListTreeIcon } from "lucide-react";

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
                "block truncate rounded-md border-s-2 py-1 ps-3 text-[0.82rem] leading-snug transition-colors",
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                isActive
                  ? "border-primary bg-accent/70 font-medium text-accent-foreground"
                  : "border-transparent text-muted-foreground hover:border-border hover:bg-accent/40 hover:text-foreground",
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

/**
 * 桌面端：悬浮目录卡。
 * 悬浮由外层容器负责（sticky + 自适应高度），本组件只负责卡片本体：
 * 更实的玻璃底 + 顶部阅读进度条，滚动时与正文明显分离。
 */
export function Toc({ items, className, title = "本页目录" }: TocProps) {
  const active = useActiveHeading(items);
  const progress = useReadingProgress();

  if (items.length === 0) return null;

  return (
    <nav
      aria-label="本页目录"
      /* toc-panel 自带通透玻璃底 + 模糊 + 阴影，
         这里不能再叠 bg-* 与 shadow-*：utilities 层会盖掉 components 层的玻璃配方。 */
      className={cn("toc-panel overflow-hidden p-4", className)}
    >
      <p className="mb-2 flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.22em] text-muted-foreground uppercase">
        <ListTreeIcon aria-hidden className="size-3.5" />
        {title}
      </p>

      {/* 阅读进度：一条贴在标题下方的细线 */}
      <div className="mb-3 h-px w-full overflow-hidden rounded-full bg-border/60">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-150 ease-[var(--ease-maple)]"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
      </div>

      <div className="toc-scroll max-h-[min(60vh,28rem)] overflow-y-auto pe-1">
        <TocLinks items={items} active={active} />
      </div>
    </nav>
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
