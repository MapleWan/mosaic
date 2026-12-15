"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  HomeIcon,
  NotebookPenIcon,
  SparklesIcon,
  UserRoundIcon,
} from "lucide-react";

import { DockGridIcon } from "@/components/layout/dock-grid-icon";
import { SpacesMenu } from "@/components/layout/spaces-menu";
import { SITE_HOME_HREF } from "@/lib/site-home";
import { cn } from "@/lib/utils";
import type { SpaceDto, Viewer } from "@maple/shared";

type MobileNavDockProps = {
  viewer: Viewer;
  spaces: SpaceDto[];
  agentsEnabled?: boolean;
};

/** 尺寸常量，与 globals.css 里的 .mobile-nav-dock-* 保持一致 */
const HANDLE_SIZE = 40; // 手柄直径 2.5rem
const LIST_WIDTH = 48; // 展开列宽（图标 2.25rem + 内边距 + 描边）
const DOCK_POS_KEY = "maple.mobile-nav-dock.pos"; // 拖动位置的本地存档
const DRAG_THRESHOLD = 5; // 超过这个位移才算拖动，否则仍算点击

/**
 * 移动端左侧导航坞：把顶栏在窄屏收起的一级入口放出来。
 *
 * 顶栏那组导航（站点主页 / 我的空间 / 我的主页 / 每日记录 / 智能体）在 md 以下
 * 整组隐藏，入口只剩汉堡抽屉里的二级列表；这里在屏幕左缘挂一枚圆形手柄，
 * 点开向内滑出一列图标，入口与桌面端一一对应，不用先开抽屉再找。
 *
 * 收起时只有一枚浮在屏幕左缘内侧的圆形手柄（2.5rem），点开向内滑出一列图标；
 * 手柄可以按住拖动，位置记在 localStorage 里，下次进来还在原地；
 * 材质沿用底部快捷坞（.launcher-dock）的玻璃胶囊语言。
 * md 以上整块不渲染——那一档顶栏本来就摆得下这些入口。
 */
export function MobileNavDock({ viewer, spaces, agentsEnabled = false }: MobileNavDockProps) {
  const [open, setOpen] = React.useState(false);
  // 手柄位置：null = 用 CSS 里的默认位（左缘内侧、垂直居中）；拖动后记下绝对坐标
  const [pos, setPos] = React.useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const pathname = usePathname();
  const dragRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = React.useRef(false);
  const mySpaces = viewer.authenticated ? spaces.filter((space) => space.canManage) : [];
  const currentSpace = mySpaces.find(
    (space) => pathname === `/${space.slug}` || pathname.startsWith(`/${space.slug}/`),
  );
  const username = viewer.user?.username;

  // 路由一变就收起：坞是浮层，留着会盖在刚打开的页面上
  React.useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Esc 收起
  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const clampPos = React.useCallback((next: { x: number; y: number }) => {
    const margin = HANDLE_SIZE / 2 + 6;
    // 上下各留一条禁区：吸顶的 header 与页脚
    // 手柄停到它们下面会被盖住（header 吸顶 z-40），或压住页脚文字
    const headerEl = document.querySelector<HTMLElement>("header#top");
    const footerEl = document.querySelector<HTMLElement>("footer");
    const headerBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 0;
    // display:none 的元素 rect 全零（如 /agents 页全局规则隐藏了 footer）：
    // 直接拿来算会把 footerTop 当成 0，纵向可拖区间被夹成零，必须按「不存在」回落到视口边界
    const footerRect = footerEl?.getBoundingClientRect();
    const footerTop =
      footerRect && footerRect.width > 0 ? footerRect.top : window.innerHeight;
    const minY = headerBottom + margin;
    // 页脚没滚进视口时 rect.top 会大于视口高，取 min 自然回落到视口边界
    const maxY = Math.max(minY, Math.min(window.innerHeight - margin, footerTop - margin));
    return {
      x: Math.min(Math.max(next.x, margin), window.innerWidth - margin),
      y: Math.min(Math.max(next.y, minY), maxY),
    };
  }, []);

  // 读回上次拖到的位置（换了设备 / 清了缓存就回落默认位）
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DOCK_POS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
      if (typeof parsed.x === "number" && typeof parsed.y === "number") {
        setPos(clampPos({ x: parsed.x, y: parsed.y }));
      }
    } catch {
      // 坏数据直接忽略，回落到默认位
    }
  }, [clampPos]);

  // 拖动后把位置写回本地，下次进来还在原地
  React.useEffect(() => {
    if (!pos) return;
    try {
      window.localStorage.setItem(DOCK_POS_KEY, JSON.stringify(pos));
    } catch {
      // 隐私模式下写不进去也不影响使用
    }
  }, [pos]);

  // 转屏 / 改窗口大小后，把手柄夹回可视区内
  React.useEffect(() => {
    function onResize() {
      setPos((prev) => (prev ? clampPos(prev) : prev));
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampPos]);

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    suppressClickRef.current = false;
    // 先抢住指针：否则手指/鼠标划出按钮的瞬间就收不到 move，拖到一半会“掉手”
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      // 抓点相对圆心的偏移：按住边角拖也不会让手柄跳到指尖底下
      offsetX: event.clientX - (rect.left + rect.width / 2),
      offsetY: event.clientY - (rect.top + rect.height / 2),
      moved: false,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved) {
      const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      if (distance < DRAG_THRESHOLD) return;
      drag.moved = true;
      setDragging(true);
    }
    setPos(clampPos({ x: event.clientX - drag.offsetX, y: event.clientY - drag.offsetY }));
  };

  const endDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag.moved) {
      // 拖完了别再顺手展开：吞掉紧随其后的那一次 click
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 400);
    }
  };

  const handleClick = () => {
    if (suppressClickRef.current) return;
    setOpen((prev) => !prev);
  };

  // 展开列贴着手柄长：默认在手柄右侧，屏幕右边不够就翻到左侧
  const listSide =
    pos && typeof window !== "undefined" && pos.x + HANDLE_SIZE / 2 + 6 + LIST_WIDTH > window.innerWidth
      ? "left"
      : "right";

  const handleStyle = pos
    ? ({ left: pos.x, top: pos.y, translate: "-50% -50%" } as React.CSSProperties)
    : undefined;

  const listStyle = pos
    ? ({
        left:
          listSide === "right"
            ? pos.x + HANDLE_SIZE / 2 + 6
            : pos.x - HANDLE_SIZE / 2 - 6 - LIST_WIDTH,
        top: pos.y,
      } as React.CSSProperties)
    : undefined;

  // 匿名访客没有这一组一级入口（顶栏同样不渲染），不必挂坞
  if (!viewer.authenticated) return null;

  const entries: { href: string; label: string; icon: React.ReactNode; active: boolean }[] = [
    {
      href: SITE_HOME_HREF,
      label: "站点主页",
      icon: <HomeIcon className="size-4" aria-hidden />,
      active: pathname === "/",
    },
  ];

  if (username) {
    entries.push({
      href: `/u/${username}`,
      label: "我的主页",
      icon: <UserRoundIcon className="size-4" aria-hidden />,
      active: pathname === `/u/${username}` || pathname.startsWith(`/u/${username}/`),
    });
  }

  entries.push({
    href: "/journal",
    label: "每日记录",
    icon: <NotebookPenIcon className="size-4" aria-hidden />,
    active: pathname === "/journal" || pathname.startsWith("/journal/"),
  });

  if (agentsEnabled) {
    entries.push({
      href: "/agents",
      label: "智能体",
      icon: <SparklesIcon className="size-4" aria-hidden />,
      active: pathname === "/agents" || pathname.startsWith("/agents/"),
    });
  }

  return (
    <>
      {/* 展开时铺一层透明遮罩：点外部收起。不压暗页面——坞只是轻量入口，不是模态层 */}
      <div
        aria-hidden
        onClick={() => setOpen(false)}
        className={cn(
          "fixed inset-0 z-[34] md:hidden",
          open ? "pointer-events-auto" : "pointer-events-none",
        )}
      />

      <button
        type="button"
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        data-dragging={dragging ? "true" : undefined}
        aria-expanded={open}
        aria-controls="mobile-nav-dock-list"
        aria-label={open ? "收起导航" : "展开导航"}
        title={`${open ? "收起导航" : "展开导航"}（按住可拖动）`}
        style={handleStyle}
        className="mobile-nav-dock-handle focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {/* 宫格图标（原稿的 iconfont 单色图标，fill 改成了 currentColor，跟主题色走） */}
        <DockGridIcon className="mobile-nav-dock-handle-icon size-4" />
      </button>

      <nav
        id="mobile-nav-dock-list"
        aria-label="移动端导航"
        data-open={open ? "true" : "false"}
        data-side={listSide}
        style={listStyle}
        className="mobile-nav-dock-list"
      >
        {entries.map((entry) => (
          <Link
            key={entry.href}
            href={entry.href}
            aria-label={entry.label}
            title={entry.label}
            aria-current={entry.active ? "page" : undefined}
            data-active={entry.active || undefined}
            className="mobile-nav-dock-item focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {entry.icon}
          </Link>
        ))}

        {mySpaces.length > 0 && (
          <SpacesMenu
            spaces={mySpaces}
            currentSpace={currentSpace}
            defaultSpaceId={viewer.user?.defaultSpaceId}
            iconOnly
            side="right"
            triggerClassName="mobile-nav-dock-item focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onNavigate={() => setOpen(false)}
          />
        )}
      </nav>
    </>
  );
}
