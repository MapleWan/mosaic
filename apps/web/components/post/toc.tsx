"use client";

import * as React from "react";
import { ArrowLeftRight, ListTree, PanelLeftClose, PanelRightClose } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { FocusControls, useFocusMode } from "@/components/layout/focus-controls";
import { cn } from "@/lib/utils";
import type { TocItem } from "@/lib/toc";

type Preference = { side: "left" | "right"; collapsed: boolean };
const preferenceKey = "mosaic:toc-pref:v3";
const initial: Preference = { side: "right", collapsed: false };

function useReadingPosition(items: TocItem[]) {
  const [position, setPosition] = React.useState({ active: "", percent: 0 });
  React.useEffect(() => {
    const headings = items.map(item => document.getElementById(item.id))
      .filter((node): node is HTMLElement => !!node);
    let frame = 0;
    function update() {
      frame = 0;
      const height = document.documentElement.scrollHeight - window.innerHeight;
      const percent = height > 0 ? Math.round(100 * Math.min(1, Math.max(0, window.scrollY / height))) : 0;
      // 二分定位阅读线上的章节，长文滚动时不逐个测量标题。
      let lo = 0;
      let hi = headings.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (headings[mid].getBoundingClientRect().top <= 104) lo = mid + 1;
        else hi = mid;
      }
      const bottom = height > 0 && window.scrollY >= height - 1;
      const active = headings[bottom ? headings.length - 1 : Math.max(0, lo - 1)]?.id ?? "";
      setPosition(old => old.active === active && old.percent === percent ? old : { active, percent });
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(document.body);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [items]);
  return position;
}

function Contents({ items, active, close }: {
  items: TocItem[];
  active: string;
  close?: () => void;
}) {
  const list = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const container = list.current;
    const link = container?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!container || !link) return;
    const top = link.offsetTop - container.scrollTop;
    if (top < 0 || top + link.offsetHeight > container.clientHeight) {
      container.scrollTop = link.offsetTop - container.clientHeight / 3;
    }
  }, [active, items]);
  const base = items.reduce((min, item) => Math.min(min, item.depth), 6);
  return (
    <nav ref={list} aria-label="文章目录" className="relative min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
      <ol className="border-s">
        {items.map(item => (
          <li key={item.id}>
            <a href={`#${encodeURIComponent(item.id)}`}
              aria-current={item.id === active ? "location" : undefined}
              onClick={close}
              style={{ paddingInlineStart: `${0.8 + (item.depth - base) * 0.8}rem` }}
              className={cn(
                "-ms-px block rounded-e-md border-s-2 border-transparent pe-2 leading-relaxed wrap-anywhere hover:bg-muted hover:text-foreground",
                close ? "py-3 text-sm" : "py-1.5 text-[0.835rem]",
                item.depth === base ? "font-medium text-foreground/85" : "text-muted-foreground",
                "aria-[current=location]:border-primary aria-[current=location]:bg-primary/8 aria-[current=location]:font-semibold aria-[current=location]:text-primary",
              )}>
              {item.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function ReadingLayout({ items, toolbar, children }: {
  items: TocItem[];
  toolbar: React.ReactNode;
  children: React.ReactNode;
}) {
  const focus = useFocusMode();
  const [pref, setPref] = React.useState(initial);
  const [open, setOpen] = React.useState(false);
  const { active, percent } = useReadingPosition(items);
  React.useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(preferenceKey) ?? "null");
      if (stored) setPref({ side: stored.side === "left" ? "left" : "right", collapsed: stored.collapsed === true });
    } catch { /* 存储不可用时使用默认布局 */ }
  }, []);
  React.useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    const closeSheet = () => { if (desktop.matches) setOpen(false); };
    desktop.addEventListener("change", closeSheet);
    return () => desktop.removeEventListener("change", closeSheet);
  }, []);

  function save(next: Preference) {
    setPref(next);
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* 仅本次生效 */ }
  }
  const left = pref.side === "left";
  const Collapse = left ? PanelLeftClose : PanelRightClose;
  const switchLabel = left ? "移到右侧" : "移到左侧";
  const hasToc = items.length > 0;
  const docked = hasToc && !pref.collapsed && !focus.focused;
  const icon = "grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <div className="reader" data-focused={focus.focused} data-side={docked ? pref.side : undefined}>
      <div className="reader-bar sticky top-0 z-30 border-b bg-background/95 backdrop-blur-xl">
        <div className="reader-width flex min-h-14 items-center gap-2 py-2">
          {toolbar}
          <FocusControls {...focus} label="专注阅读" />
          {hasToc && (
            <>
              {pref.collapsed && !focus.focused && (
                <button className="hidden items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-muted lg:flex"
                  onClick={() => save({ ...pref, collapsed: false })}>
                  <ListTree className="size-4" />展开目录
                </button>
              )}
              <Sheet open={open} onOpenChange={setOpen}>
                <SheetTrigger className="reader-contents flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-2 text-sm hover:bg-muted lg:hidden">
                  <ListTree className="size-4" />目录
                </SheetTrigger>
                <SheetContent side="bottom" className="mx-auto max-h-[78dvh] max-w-2xl rounded-t-2xl px-5 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
                  onOpenAutoFocus={event => {
                    const current = event.currentTarget as HTMLElement;
                    const link = current.querySelector<HTMLElement>('[aria-current="location"]');
                    if (link) { event.preventDefault(); link.focus({ preventScroll: true }); }
                  }}>
                  <SheetTitle>文章目录 <span className="ms-2 text-xs font-normal text-muted-foreground">已读 {percent}%</span></SheetTitle>
                  <Contents items={items} active={active} close={() => setOpen(false)} />
                </SheetContent>
              </Sheet>
            </>
          )}
        </div>
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-primary" style={{ transform: `scaleX(${percent / 100})` }} />
      </div>
      <div className="reader-width reader-body">
        <article className="post-reading-column min-w-0">{children}</article>
        {docked && (
          <aside className="sticky top-24 hidden max-h-[calc(100dvh-8rem)] min-w-0 flex-col gap-3 self-start lg:flex">
            <div className="flex items-center gap-1">
              <ListTree className="me-1 size-4 text-primary" />
              <h2 className="text-sm font-semibold">目录</h2>
              <span className="ms-1 me-auto text-xs text-muted-foreground tabular-nums">{percent}%</span>
              <button className={icon} title={switchLabel} aria-label={switchLabel} onClick={() => save({ ...pref, side: left ? "right" : "left" })}>
                <ArrowLeftRight className="size-4" />
              </button>
              <button className={icon} title="收起目录" aria-label="收起目录" onClick={() => save({ ...pref, collapsed: true })}>
                <Collapse className="size-4" />
              </button>
            </div>
            <Contents items={items} active={active} />
          </aside>
        )}
      </div>
    </div>
  );
}
