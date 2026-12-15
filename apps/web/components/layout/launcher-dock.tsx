"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/** 上滑多少像素算一次「滑动打开」 */
const SWIPE_OPEN_THRESHOLD = 26;
/** 向上拖拽时的最大跟手位移 */
const MAX_PULL = 14;
/** 滑动触发后吞掉紧随其后的原生 click，避免重复打开 */
const CLICK_SUPPRESS_MS = 320;

type LauncherDockButtonProps = Omit<React.ComponentPropsWithoutRef<"button">, "children"> & {
  /** 按钮图标（仅图标展示，不显示文字；文字只用于 aria-label / title） */
  icon: React.ReactNode;
  /** 入口名称：作为默认 title / aria-label，不渲染成可见文字 */
  label: string;
  /** 跟在文案后的角标，如便笺今日条数 */
  badge?: React.ReactNode;
  /** 面板是否已打开：高亮按钮，但不改变点击语义 */
  active?: boolean;
};

/**
 * 底部快捷坞里的入口按钮：同时支持「点击打开」与「按住上滑打开」。
 *
 * 手势放在按钮自身上（而不是整个坞）：两个入口各自只管自己的面板。
 * 上滑时按钮跟着手指抬起一截给出跟手感，越过阈值即视作一次点击触发 onClick；
 * 随后用一个短时间窗吞掉浏览器补发的原生 click，避免 Popover 这类切换式触发器被开消两次。
 */
export const LauncherDockButton = React.forwardRef<HTMLButtonElement, LauncherDockButtonProps>(
  function LauncherDockButton(
    {
      icon,
      label,
      badge,
      active = false,
      className,
      style,
      onClick,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      ...props
    },
    forwardedRef,
  ) {
    const innerRef = React.useRef<HTMLButtonElement | null>(null);
    const startY = React.useRef<number | null>(null);
    const suppressClickUntil = React.useRef(0);
    const [pull, setPull] = React.useState(0);

    const setRefs = React.useCallback(
      (node: HTMLButtonElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === "function") forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [forwardedRef],
    );

    function resetPull() {
      startY.current = null;
      setPull(0);
    }

    function handlePointerDown(event: React.PointerEvent<HTMLButtonElement>) {
      onPointerDown?.(event);
      // 只响应主键（鼠标左键 / 触摸 / 触控笔），右键菜单不参与手势
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (event.defaultPrevented) return;
      startY.current = event.clientY;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* 不支持指针捕获的浏览器：手势仍能跟随，只是滑出按钮范围后会断 */
      }
    }

    function handlePointerMove(event: React.PointerEvent<HTMLButtonElement>) {
      onPointerMove?.(event);
      if (startY.current === null) return;
      const deltaY = event.clientY - startY.current;
      // 只跟手向上拖：向下拖不产生位移，也不抢页面滚动
      setPull(deltaY < 0 ? Math.max(deltaY, -MAX_PULL) : 0);
    }

    function finishPointer(event: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) {
      if (startY.current === null) return;
      const deltaY = event.clientY - startY.current;
      resetPull();
      if (cancelled) return;
      if (deltaY > -SWIPE_OPEN_THRESHOLD) return;
      // 越过阈值：把这次上滑当作一次点击，并吞掉随后补发的原生 click
      suppressClickUntil.current = Date.now() + CLICK_SUPPRESS_MS;
      if (onClick) {
        onClick(event as unknown as React.MouseEvent<HTMLButtonElement>);
      } else {
        // 没有业务 onClick 时退回原生 click，清掉抑制窗口避免被吞
        suppressClickUntil.current = 0;
        event.currentTarget.click();
      }
    }

    function handlePointerUp(event: React.PointerEvent<HTMLButtonElement>) {
      onPointerUp?.(event);
      finishPointer(event, false);
    }

    function handlePointerCancel(event: React.PointerEvent<HTMLButtonElement>) {
      onPointerCancel?.(event);
      finishPointer(event, true);
    }

    function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
      if (Date.now() < suppressClickUntil.current) {
        suppressClickUntil.current = 0;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      onClick?.(event);
    }

    return (
      <button
        ref={setRefs}
        type="button"
        {...props}
        aria-label={props["aria-label"] ?? label}
        title={props.title ?? `${label} · 点击或上滑打开`}
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        data-active={active || undefined}
        style={{
          ...style,
          translate: pull !== 0 ? `0 ${pull}px` : style?.translate,
        }}
        className={cn(
          "launcher-dock-item",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          className,
        )}
      >
        <span className="launcher-dock-item-icon">{icon}</span>
        {badge}
      </button>
    );
  },
);
