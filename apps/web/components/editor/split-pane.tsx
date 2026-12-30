"use client";

import * as React from "react";
import { GripVertical } from "lucide-react";

const widthKey = "mosaic:editor:source-width";
const clamp = (n: number) => Math.max(25, Math.min(75, Math.round(n)));

type Pane<T extends HTMLElement> = React.RefObject<T | null>;

export function useSplitPane(active: boolean, source: Pane<HTMLTextAreaElement>, preview: Pane<HTMLDivElement>, content: string) {
  const [width, setWidth] = React.useState(50);
  const [linked, setLinked] = React.useState(true);
  React.useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(widthKey));
      if (saved >= 25 && saved <= 75) setWidth(saved);
    } catch { /* 隐私模式下使用等宽布局 */ }
  }, []);

  React.useLayoutEffect(() => {
    if (!active || !linked || !source.current || !preview.current) return;
    const left = source.current;
    const right = preview.current;
    let driver: HTMLElement = left;
    const pending = new Map<HTMLElement, number>();
    const range = (pane: HTMLElement) => Math.max(0, pane.scrollHeight - pane.clientHeight);
    function sync() {
      const target = driver === left ? right : left;
      const max = range(driver);
      if (!max) return;
      const top = range(target) * Math.min(1, Math.max(0, driver.scrollTop / max));
      if (Math.abs(target.scrollTop - top) < 0.5) return;
      target.scrollTop = top;
      // 记录浏览器实际采用的位置，忽略本次写入触发的回滚事件。
      pending.set(target, target.scrollTop);
    }
    function scroll(event: Event) {
      const pane = event.currentTarget as HTMLElement;
      const expected = pending.get(pane);
      pending.delete(pane);
      if (expected !== undefined && Math.abs(expected - pane.scrollTop) < 0.5) return;
      driver = pane;
      sync();
    }
    const observer = new ResizeObserver(sync);
    for (const pane of [left, right]) {
      pane.addEventListener("scroll", scroll, { passive: true });
      observer.observe(pane);
    }
    // 预览异步完成代码高亮或加载图片后，滚动范围也会改变。
    if (right.firstElementChild) observer.observe(right.firstElementChild);
    sync();
    return () => {
      observer.disconnect();
      for (const pane of [left, right]) pane.removeEventListener("scroll", scroll);
    };
  }, [active, linked, source, preview, content]);

  return { width, setWidth, linked, setLinked };
}

export function SplitHandle({ width, setWidth }: { width: number; setWidth: (n: number) => void }) {
  function save(n: number) {
    setWidth(clamp(n));
    try { localStorage.setItem(widthKey, String(clamp(n))); } catch { /* 仅本次生效 */ }
  }
  function at(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
    return clamp((event.clientX - rect.left) / rect.width * 100);
  }
  return (
    <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="调整源码与预览宽度"
      aria-valuemin={25} aria-valuemax={75} aria-valuenow={width}
      title="拖动调整宽度，双击等分，方向键微调"
      className="split-handle"
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) setWidth(at(event));
      }}
      onPointerUp={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) save(at(event));
      }}
      onDoubleClick={() => save(50)}
      onKeyDown={event => {
        const step = event.shiftKey ? 5 : 1;
        const keys: Record<string, number> = { ArrowLeft: width - step, ArrowRight: width + step, Home: 25, End: 75, Enter: 50 };
        if (!Object.hasOwn(keys, event.key)) return;
        event.preventDefault();
        save(keys[event.key]);
      }}>
      <GripVertical aria-hidden size={16} />
    </div>
  );
}
