import type { ReactNode } from "react";

/** 路由切换时重新挂载，让页面内容完成一次轻量入场。 */
export default function Template({ children }: { children: ReactNode }) {
  return <div className="motion-page">{children}</div>;
}
