"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { cn } from "@/lib/utils";

/**
 * 全站导航 loading 的统一状态源 + 顶栏细进度条 + 局部刷新 dim。
 *
 * Premium 调性（见 spark-output/context/motion-plan.json）：
 * - 不引入 nprogress 等新依赖，纯手写，复用 --ease-maple / --motion-* token。
 * - 进度条是全站唯一允许近似 linear 持续推进的元素（规范例外）。
 * - prefers-reduced-motion 下由 globals.css 的全局降级块统一清零动画/过渡。
 *
 * pending 检测：捕获阶段拦截同源 <a> 点击 / popstate（前进后退），
 * 由 pathname 或 searchParams 变化判定完成。
 *
 * 关键设计（修 bug 用）：状态用 { id, active } 而非单一布尔。
 * - id 每开始一次导航自增：让进度条即使上一次卡住也能在下次点击重新起动画
 *   （布尔 pending 若被卡在 true，后续 setPending(true) 是无变化，动画不再重启 → 表现为「卡死不动」）。
 * - active 才驱动 dim 与完成判定。
 * - 只在 URL 真正会变时 begin（排除指向当前地址的链接 / 仅 hash 变化），
 *   否则 pathname/search 不变化 → 完成判定永不触发 → active 卡住。
 */

type NavProgressValue = { id: number; active: boolean };

const NavProgressContext = React.createContext<NavProgressValue>({ id: 0, active: false });

/** 读取当前导航状态：id 为第几次导航（单调自增），active 为是否进行中 */
export function useNavProgress(): NavProgressValue {
  return React.useContext(NavProgressContext);
}

/** 读取当前是否处于导航 pending 中（供 PendingDim 使用） */
export function useNavPending(): boolean {
  return React.useContext(NavProgressContext).active;
}

const NAV_TIMEOUT_MS = 4_000;

export function NavProgressProvider({ children }: { children: React.ReactNode }) {
  const [nav, setNav] = React.useState<NavProgressValue>({ id: 0, active: false });
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? "";
  const activeRef = React.useRef(false);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };

  // 完成：路由或查询串变化后清除 active 与兜底计时器
  React.useEffect(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    clearTimer();
    setNav((n) => ({ ...n, active: false }));
  }, [pathname, search]);

  React.useEffect(() => {
    function begin() {
      activeRef.current = true;
      setNav((n) => ({ id: n.id + 1, active: true }));
      clearTimer();
      // 兜底：即便这次「导航」因异常始终没有触发 pathname 变化，也强制收尾，绝不让进度条永久停留
      timeoutRef.current = setTimeout(() => {
        activeRef.current = false;
        timeoutRef.current = null;
        setNav((n) => ({ ...n, active: false }));
      }, NAV_TIMEOUT_MS);
    }

    function onClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const href = anchor.getAttribute("href");
      if (!href) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      // 与当前地址完全一致（含 hash）→ 不会产生路由变化 → 不启动，否则会卡住
      if (
        url.pathname === window.location.pathname &&
        url.search === window.location.search &&
        url.hash === window.location.hash
      ) {
        return;
      }
      // 仅 hash 变化（同页锚点滚动）不算导航
      if (
        url.pathname === window.location.pathname &&
        url.search === window.location.search &&
        url.hash
      ) {
        return;
      }
      begin();
    }

    window.addEventListener("click", onClick, true);
    window.addEventListener("popstate", begin);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", begin);
      clearTimer();
    };
  }, []);

  return <NavProgressContext.Provider value={nav}>{children}</NavProgressContext.Provider>;
}

/**
 * 顶栏细进度条：贴 sticky header 底边、整屏宽的 2px 线。
 * 每次导航（nav.id 自增）都从头重启推进动画，即便上一次异常未收尾也不会「冻住」：
 * pending 起 → 200ms 快速冲到 22%（Anticipation），再两段缓慢爬升；
 * 完成 → 200ms 冲满 100%，随后淡出并复位。
 */
export function TopProgressBar() {
  const { id, active } = useNavProgress();
  const [scale, setScale] = React.useState(0);
  const [opacity, setOpacity] = React.useState(0);
  const [transition, setTransition] = React.useState("none");

  React.useEffect(() => {
    // 首次挂载（尚未发生过导航）不播放
    if (id === 0) return;

    if (active) {
      const timers: ReturnType<typeof setTimeout>[] = [];
      setTransition("none");
      setScale(0);
      setOpacity(1);
      const raf = requestAnimationFrame(() => {
        setTransition("transform 200ms cubic-bezier(0.22, 1, 0.36, 1)");
        setScale(0.22);
      });
      timers.push(
        setTimeout(() => {
          setTransition("transform 1800ms cubic-bezier(0.22, 1, 0.36, 1)");
          setScale(0.55);
        }, 260),
      );
      timers.push(
        setTimeout(() => {
          setTransition("transform 2400ms cubic-bezier(0.22, 1, 0.36, 1)");
          setScale(0.86);
        }, 420),
      );
      return () => {
        cancelAnimationFrame(raf);
        timers.forEach(clearTimeout);
      };
    }

    setTransition(
      "transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease 160ms",
    );
    setScale(1);
    setOpacity(0);
    const reset = setTimeout(() => {
      setTransition("none");
      setScale(0);
    }, 420);
    return () => clearTimeout(reset);
  }, [id, active]);

  if (id === 0 || (!active && opacity === 0 && scale === 0)) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden"
      style={{ opacity, transition: "opacity 150ms ease" }}
      role="progressbar"
      aria-hidden
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(scale * 100)}
    >
      <div
        className="h-full w-full origin-left bg-primary"
        style={{ transform: `scaleX(${scale})`, transition, boxShadow: "0 0 8px color-mix(in srgb, var(--primary) 55%, transparent)" }}
      />
    </div>
  );
}

/**
 * 局部刷新的内容 dim 包装：用于原地数据刷新（如 router.refresh）期间，
 * 把当前内容降到 50% 透明 + 禁用交互，新数据到位后柔和恢复（Disney Staging）。
 * 注意：经由 <Link> 的路由切换（含翻页）会被上轮加的 loading.tsx 骨架接管，
 * 旧内容不保留，PendingDim 主要在骨架不覆盖的原地刷新场景才有可见效果。
 */
export function PendingDim({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const pending = useNavPending();
  return (
    <div
      data-pending={pending ? "true" : undefined}
      className={cn(
        "transition-[opacity,filter] duration-[var(--motion-standard)] ease-[var(--ease-maple)]",
        "data-[pending=true]:pointer-events-none data-[pending=true]:opacity-50 data-[pending=true]:blur-[0.5px]",
        // reduced-motion：移除过渡时长，保留功能性降透明与交互禁用
        "motion-reduce:transition-none",
        className,
      )}
    >
      {children}
    </div>
  );
}
