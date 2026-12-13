import type { ReactNode } from "react";

/**
 * 智能体区统一外壳：容器宽度与上下留白只在这里定义（与 journal / settings 同口径），
 * 页面内不再写 shell div。
 */
export default function AgentsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col px-4 py-10 sm:px-6 sm:py-12">
      {children}
    </div>
  );
}
