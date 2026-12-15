import type { SVGProps } from "react";

import { cn } from "@/lib/utils";

/**
 * 导航坞手柄图标：三块方格 + 右上角一颗圆点的网格。
 *
 * 原稿是 iconfont 的单色图标（fill 写死灰），这里改成 currentColor：
 * 颜色继承所在按钮的文字色，跟着主题（mint / kraft / violet × 明暗）一起变。
 */
export function DockGridIcon({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 1024 1024"
      aria-hidden
      focusable="false"
      className={cn("size-4", className)}
      {...props}
    >
      <path
        fill="currentColor"
        d="M473.744 541.92a16 16 0 0 1 16 16v249.728a16 16 0 0 1-16 16H224a16 16 0 0 1-16-16V557.92a16 16 0 0 1 16-16h249.744z m322.784 0a16 16 0 0 1 16 16v249.728a16 16 0 0 1-16 16h-249.76a16 16 0 0 1-16-16V557.92a16 16 0 0 1 16-16h249.76z m-354.784 48H256v185.728h185.744V589.92z m322.784 0h-185.76v185.728h185.76V589.92zM676.528 208a152 152 0 1 1 0 304 152 152 0 0 1 0-304z m-202.784 11.136a16 16 0 0 1 16 16v249.728a16 16 0 0 1-16 16H224a16 16 0 0 1-16-16V235.136a16 16 0 0 1 16-16h249.744zM676.528 256a104 104 0 1 0 0 208 104 104 0 0 0 0-208z m-234.784 11.136H256v185.728h185.744V267.136z"
      />
    </svg>
  );
}
