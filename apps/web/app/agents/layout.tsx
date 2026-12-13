import type { ReactNode } from "react";

/**
 * 智能体区统一外壳：整页恰好一屏（顶栏 + 对话，全站页脚在这一条路由隐藏），只有对话区内部滚动。
 *
 * 高度链是 body(100dvh, overflow hidden) → main(flex column, min-h-0) → 这里 flex-1 min-h-0，
 * 具体规则收在 globals.css 的 `body:has(.agents-shell)` 里，页面里不写内联高度。
 *
 * 宽度用全站容器宽（max-w-page = 86rem）：双栏里左栏是导航、右栏是正文，
 * 4xl / 6xl 会把消息列压成一条窄缝。
 */
export default function AgentsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="agents-shell mx-auto flex w-full min-h-0 flex-1 max-w-page flex-col px-2 py-2 sm:px-4 sm:py-3">
      {children}
    </div>
  );
}
