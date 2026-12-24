import type { ReactNode } from "react";

/**
 * 资产中枢布局：/assets 已从 /settings/assets 升为独立顶级入口，
 * 容器沿用全站页面外壳惯例（settings / journal 同款垂直节奏）。
 *
 * 宽度取 max-w-6xl（settings 用 4xl）：六个列表页本身不需要这么宽，
 * 但 skills/:id 的全页编辑器是三栏（200px 文件树 + 编辑器 + 280px 信息面板），
 * 4xl 会把编辑器中栏压成窄缝；列表页多出的留白可接受，只在这里定一次宽度。
 */
export default function AssetsLayout({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-12">{children}</div>;
}
