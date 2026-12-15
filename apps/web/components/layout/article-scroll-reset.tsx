"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

/**
 * 切换文章时回到页面顶部。
 *
 * Next App Router 自带回顶逻辑，但它有两条会让「切到另一篇文章仍停在旧位置」的缝：
 * - 路由段顶边仍在视口内时会提前 return，不再补滚；
 * - 站点 html 上有 scroll-behavior: smooth，回顶会变成动画，中途被打断就停在半路。
 * 所以这里不依赖框架行为，而是自己把位置钉死：
 * 1. 点击瞬间先回顶（不等 React 提交，用户马上看到顶部）；
 * 2. 路由切换后再回顶一次，并补两帧 + 一次延时，抵消流式渲染 / 浏览器滚动恢复带来的位移；
 * 3. 回顶一律用「临时关掉 smooth + 直接写 scrollTop」，不依赖 scrollTo 的 behavior:"instant"
 *    （部分浏览器不认这个枚举值会直接抛错）。
 *
 * 例外：浏览器前进 / 后退交给浏览器自己的滚动恢复，不做干预。
 */

/** 文章路由：/<space>/posts/<slug> */
const ARTICLE_PATH = /\/posts\/[^/]+\/?$/;

/** 模块级记录上一个路径：组件被重挂载（Fast Refresh、布局重建）时仍能比较出「换页了」 */
let lastPath: string | null = null;

/** 最近一次 popstate（浏览器前进 / 后退）到达的路径：用来区分「回退」与「主动跳转」 */
let poppedPath: string | null = null;

function isArticlePath(path: string): boolean {
  return ARTICLE_PATH.test(path);
}

/**
 * 立刻回到顶部。
 * 直接写 scrollTop 比 scrollTo 更兼容；写之前先把 html 的 scroll-behavior 临时改成 auto，
 * 否则站点全局的 smooth 会把这次滚动变成动画。
 */
function scrollToTopInstant(): void {
  const html = document.documentElement;
  const previous = html.style.scrollBehavior;
  html.style.scrollBehavior = "auto";
  try {
    // 强制一次回流，保证 scroll-behavior:auto 已经生效（对齐 Next 的做法）
    html.getClientRects();
    html.scrollTop = 0;
    document.body.scrollTop = 0;
    window.scrollTo(0, 0);
  } finally {
    html.style.scrollBehavior = previous;
  }
}

export function ArticleScrollReset() {
  const pathname = usePathname();

  // 记录前进 / 后退到达的路径：这两次交给浏览器自己的滚动恢复，不强制回顶
  React.useEffect(() => {
    const onPopState = () => {
      poppedPath = window.location.pathname;
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // 点击站内文章链接的瞬间先回顶：不依赖框架的滚动时机，用户点完立刻看到顶部
  React.useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a");
      if (!anchor) return;
      if (anchor.hasAttribute("download")) return;
      const targetAttr = anchor.getAttribute("target");
      if (targetAttr && targetAttr !== "_self") return;

      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;

      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (!isArticlePath(url.pathname)) return;
      // 只处理「文章 → 文章」：列表页点进文章交给框架自己的回顶，不在这里抢
      if (!isArticlePath(window.location.pathname)) return;

      scrollToTopInstant();
    };

    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // 路由切换后补一次回顶，并连补两帧 + 一次延时，抵消流式渲染 / 滚动恢复带来的位移
  React.useEffect(() => {
    const prevPath = lastPath;
    lastPath = pathname;

    if (prevPath === null || prevPath === pathname) return;
    // 只处理「文章 → 文章」：列表页之间的切换交给框架与浏览器
    if (!isArticlePath(prevPath) || !isArticlePath(pathname)) return;
    // 浏览器前进 / 后退：保留浏览器自己的滚动恢复
    if (poppedPath === pathname) return;
    // 带 hash 的跳转（目录锚点）交给浏览器定位
    if (window.location.hash) return;

    scrollToTopInstant();

    let frame = 0;
    let timer = 0;
    let cancelled = false;
    const guard = () => {
      if (!cancelled) scrollToTopInstant();
    };
    // 用户自己开始滚动就放弃补写，别把人拽回顶部
    const cancel = () => {
      cancelled = true;
    };
    window.addEventListener("wheel", cancel, { passive: true });
    window.addEventListener("touchstart", cancel, { passive: true });
    window.addEventListener("keydown", cancel);

    frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(guard);
      timer = window.setTimeout(guard, 250);
    });

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener("wheel", cancel);
      window.removeEventListener("touchstart", cancel);
      window.removeEventListener("keydown", cancel);
    };
  }, [pathname]);

  return null;
}
