"use client";

import * as React from "react";
import { ListOrderedIcon, XIcon } from "lucide-react";

import { turnAnchorId, type ChatTurn } from "./chat-model";
import { cn } from "@/lib/utils";

/**
 * 少于这个轮次不出定位条：一两轮问答本来就在一屏里，多一条轨道只是噪音。
 * 宿主（agent-chat）拼右缘留白时也要用同一个值，否则两边门槛会漂移。
 */
export const AGENT_TURN_NAV_MIN_TURNS = 3;

/** 滚动条几乎没得滚时不出条：位置比例全挤在一起，点哪都是同一屏 */
const SCROLLABLE_PX = 160;
/** 跳转后提问气泡距容器顶部的留白，贴着边缘会让人以为滚过头了 */
const TURN_INSET = 24;
/** 判定「当前轮」的阅读线：越过这条线的最后一条提问算当前 */
const ACTIVE_LINE = 96;

type Tick = {
  id: string;
  /** 该轮提问在整篇内容里的位置比例（0–1），映射到轨道高度上 */
  ratio: number;
  /** 「第 N 轮：摘要」，刻度只有 3px 高，读屏与 tooltip 全靠它 */
  label: string;
};

export type AgentTurnNavigatorProps = {
  /** 对话区的滚动容器：定位、跳转、监听都围绕它 */
  scrollRef: React.RefObject<HTMLDivElement | null>;
  turns: ChatTurn[];
  /** 跳转前通知宿主：别再跟随流式内容把视图拽回底部 */
  onBeforeJump?: () => void;
  className?: string;
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 触屏没有 hover，选完就该把面板收起；鼠标下留着面板方便连续跳几轮 */
function hasFineHover(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 会话轮次定位条：把每一轮提问映射成右缘轨道上的一个刻度，
 * 悬停 / 聚焦展开提问摘要列表，点刻度或点列表项就把视图拽到那轮提问上。
 *
 * 长会话里滚动条只能告诉用户「很长」，答不了「哪一轮问过这个」；
 * 已有的会话搜索是跨会话按标题找，也替代不了单会话内的定位。
 * 位置全部现量 DOM（提问气泡的锚点 id），不额外要求服务端返回轮次索引 ——
 * 流式内容一直在长高，任何缓存的位置都会漂。
 *
 * 只挂在 `/agents` 工作台的 page 变体上：右下角浮层是「随手问一句」，
 * 宽度不够再养一层展开面板，真要回头翻长会话应该去完整页面接着聊。
 */
export function AgentTurnNavigator({
  scrollRef,
  turns,
  onBeforeJump,
  className,
}: AgentTurnNavigatorProps) {
  const [open, setOpen] = React.useState(false);
  /** 点轨道钉住：触屏没有 hover，靠它把列表留在屏幕上 */
  const [pinned, setPinned] = React.useState(false);
  const [ticks, setTicks] = React.useState<Tick[]>([]);
  const [activeId, setActiveId] = React.useState<string>("");
  const [viewport, setViewport] = React.useState({ top: 0, height: 1 });
  const [scrollable, setScrollable] = React.useState(false);

  const rootRef = React.useRef<HTMLElement | null>(null);
  const listRef = React.useRef<HTMLOListElement | null>(null);
  /**
   * turns 走旁路引用：流式 token 每批都会换一个新数组，如果 measure 直接依赖它，
   * 监听器与 ResizeObserver 会被反复拆建 —— 位置本身仍然要现量，只是不必重挂监听。
   */
  const turnsRef = React.useRef(turns);
  React.useLayoutEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  /** 量一次：提问气泡的位置比例、当前轮、视口占位 */
  const measure = React.useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const docHeight = container.scrollHeight;
    if (docHeight - container.clientHeight <= SCROLLABLE_PX) {
      setScrollable(false);
      return;
    }
    const containerTop = container.getBoundingClientRect().top;
    const scrollTop = container.scrollTop;
    const next: Tick[] = [];
    let active = "";
    for (const turn of turnsRef.current) {
      const anchor = document.getElementById(turnAnchorId(turn.id));
      if (!anchor) continue;
      const top = anchor.getBoundingClientRect().top - containerTop + scrollTop;
      next.push({ id: turn.id, ratio: clamp01(top / docHeight), label: turnLabel(turn) });
      // 锚点是按顺序渲染的，最后一条越过阅读线的就是当前轮
      if (top - scrollTop <= ACTIVE_LINE) active = turn.id;
    }
    if (next.length === 0) {
      setScrollable(false);
      return;
    }
    setScrollable(true);
    // 滚动每帧都要量，位置没实质变化就别拿新数组去触发重渲染
    setTicks((previous) => (sameTicks(previous, next) ? previous : next));
    setActiveId(active || next[0].id);
    setViewport({ top: clamp01(scrollTop / docHeight), height: clamp01(container.clientHeight / docHeight) });
  }, [scrollRef]);

  /** 滚动 / 尺寸变化都只做一次 rAF 内的测量，避免每帧重复读布局 */
  React.useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    let frame = 0;
    const schedule = () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    // 流式 token 只让内容长高、不触发 scroll，必须靠 ResizeObserver 补上
    const content = container.firstElementChild;
    const observer = new ResizeObserver(schedule);
    container.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    observer.observe(container);
    if (content) observer.observe(content);
    schedule();
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      container.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
    };
  }, [measure, scrollRef]);

  // 新提问进来后 DOM 还没排好，量不到锚点，下一帧补一次
  React.useEffect(() => {
    const frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [measure, turns.length]);

  // 钉住时点外面就收起：Esc 也一样，不留一个关不掉的浮层
  React.useEffect(() => {
    if (!pinned) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target)) return;
      setPinned(false);
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [pinned]);

  /** 列表里的当前项要一直看得见：只滚面板自己，不碰外层对话区 */
  React.useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>('[data-active="true"]');
    if (!list || !item) return;
    const relative = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (relative < 8) list.scrollTop += relative - 8;
    else if (relative + item.offsetHeight > list.clientHeight - 8) {
      list.scrollTop += relative + item.offsetHeight - list.clientHeight + 8;
    }
  }, [open, activeId]);

  const jump = React.useCallback(
    (id: string) => {
      const container = scrollRef.current;
      const anchor = document.getElementById(turnAnchorId(id));
      if (!container || !anchor) return;
      // 先让宿主停止跟随底部，否则这一跳会被流式补底拽回去
      onBeforeJump?.();
      const top =
        anchor.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop -
        TURN_INSET;
      container.scrollTo({
        top: Math.max(0, top),
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
      setActiveId(id);
      if (!hasFineHover()) {
        setOpen(false);
        setPinned(false);
      }
    },
    [onBeforeJump, scrollRef],
  );

  const close = React.useCallback(() => {
    setOpen(false);
    setPinned(false);
  }, []);

  if (!scrollable || turns.length < AGENT_TURN_NAV_MIN_TURNS) return null;

  const visible = open || pinned;

  return (
    <nav
      ref={rootRef}
      aria-label="会话轮次定位"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && !pinned) setOpen(false);
      }}
      onFocusCapture={() => setOpen(true)}
      onBlurCapture={(event) => {
        if (pinned) return;
        if (event.relatedTarget instanceof Node && rootRef.current?.contains(event.relatedTarget)) return;
        setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
      className={cn(
        // 不贴右缘：那 10px 是原生滚动条的可拖区，轨道压在它上面就拖不动了
        "absolute top-1/2 right-3 z-10 -translate-y-1/2",
        className,
      )}
    >
      {/* 轨道 */}
      <div className="relative h-[min(48vh,20rem)] w-5">
        <button
          type="button"
          onClick={() => (pinned ? close() : setPinned(true))}
          aria-label="展开轮次列表"
          aria-expanded={visible}
          title={`${turns.length} 轮提问`}
          className="absolute inset-0 cursor-pointer rounded-full"
        >
          <span aria-hidden className="absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-foreground/8" />
          <span
            aria-hidden
            className="absolute left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-foreground/22 transition-[top,height] duration-[var(--motion-standard)] ease-[var(--ease-maple)]"
            style={{ top: `${viewport.top * 100}%`, height: `${Math.max(0.06, viewport.height) * 100}%` }}
          />
        </button>

        {ticks.map((tick) => {
          const isActive = tick.id === activeId;
          return (
            <button
              key={tick.id}
              type="button"
              onClick={() => jump(tick.id)}
              aria-label={tick.label}
              aria-current={isActive ? "true" : undefined}
              title={tick.label}
              className="group absolute left-1/2 grid h-3.5 w-4 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              style={{ top: `${tick.ratio * 100}%` }}
            >
              <span
                aria-hidden
                className={cn(
                  "h-[3px] rounded-full transition-[width,background-color] duration-[var(--motion-quick)] ease-[var(--ease-maple)]",
                  isActive
                    ? "w-3.5 bg-primary"
                    : "w-2 bg-muted-foreground/45 group-hover:w-3 group-hover:bg-foreground",
                )}
              />
            </button>
          );
        })}
      </div>

      {visible && (
        <TurnListPanel
          turns={turns}
          activeId={activeId}
          listRef={listRef}
          onClose={close}
          onJump={jump}
        />
      )}
    </nav>
  );
}

/** 滚动时每帧都在重渲染轨道，列表本身没必要跟着跑 —— 它只关心 turns 与当前轮 */
const TurnListPanel = React.memo(function TurnListPanel({
  turns,
  activeId,
  listRef,
  onClose,
  onJump,
}: {
  turns: ChatTurn[];
  activeId: string;
  listRef: React.RefObject<HTMLOListElement | null>;
  onClose: () => void;
  onJump: (id: string) => void;
}) {
  return (
    <div
      className={cn(
        "absolute right-full top-1/2 mr-1 w-[16.5rem] -translate-y-1/2",
        "rounded-[var(--radius-lg)] border border-border/60 bg-card/90 p-1.5 shadow-lg backdrop-blur-md",
        "animate-in fade-in-0 slide-in-from-right-2 duration-[var(--motion-quick)] ease-[var(--ease-maple)]",
      )}
    >
      <div className="flex items-center justify-between gap-2 px-1.5 py-1">
        <p className="flex items-center gap-1.5 font-mono text-[0.6rem] tracking-[0.18em] text-muted-foreground uppercase">
          <ListOrderedIcon aria-hidden className="size-3" />
          轮次 {turns.length}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起轮次列表"
          title="收起"
          className="grid size-5 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <XIcon aria-hidden className="size-3" />
        </button>
      </div>

      <ol ref={listRef} className="agent-panel-scroll max-h-[min(48vh,18rem)] overflow-y-auto">
        {turns.map((turn) => {
          const isActive = turn.id === activeId;
          return (
            <li key={turn.id}>
              <button
                type="button"
                onClick={() => onJump(turn.id)}
                data-active={isActive ? "true" : undefined}
                aria-current={isActive ? "true" : undefined}
                className={cn(
                  "flex w-full cursor-pointer items-start gap-2 rounded-[var(--radius-md)] px-2 py-1.5 text-left text-[0.72rem] leading-snug",
                  "transition-colors duration-[var(--motion-quick)] ease-[var(--ease-maple)]",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  isActive
                    ? "bg-accent/70 text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                )}
              >
                <span className="mt-px w-4 shrink-0 font-mono text-[0.62rem] tabular-nums text-muted-foreground/70">
                  {turn.index}
                </span>
                <span className="line-clamp-2 min-w-0 flex-1 break-words">
                  {turn.preview || "（没有文字，只有附图）"}
                </span>
                {turn.imageCount > 0 && (
                  <span className="mt-px shrink-0 font-mono text-[0.6rem] text-muted-foreground/60">
                    {turn.imageCount} 图
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
});

/** 比例保留到 0.1% 再比：亚像素拖动不算位置变化，没必要重渲染整列刻度 */
function sameTicks(previous: Tick[], next: Tick[]): boolean {
  if (previous.length !== next.length) return false;
  return next.every((tick, index) => {
    const before = previous[index];
    return (
      before !== undefined &&
      before.id === tick.id &&
      Math.abs(before.ratio - tick.ratio) < 0.001
    );
  });
}

/** 刻度只有 3px 高，读屏与 tooltip 全靠这句摘要 */
function turnLabel(turn: ChatTurn): string {
  return `第 ${turn.index} 轮：${turn.preview || "（没有文字，只有附图）"}`;
}
