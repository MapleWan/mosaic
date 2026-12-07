import type { SVGProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Mosaic 品牌标记：六块柔和圆角拼块绕中心环形咬合，薄荷 / 米沙 / 紫汀三色交替，
 * 每块带一层极淡投影压出叠放次序。
 *
 * 色值与几何取自品牌稿。渐变 id 固定不随机：同页多处渲染时都会引用同一份 defs，
 * 内容完全一致，不会互相污染；也因此不能在同页再放另一套同名渐变。
 */
export function MosaicMark({
  className,
  animated = false,
  ...props
}: SVGProps<SVGSVGElement> & { animated?: boolean }) {
  return (
    <svg
      viewBox="0 0 512 512"
      aria-hidden
      focusable="false"
      className={cn("size-9", animated && "mosaic-mark--assemble", className)}
      {...props}
    >
      <defs>
        <linearGradient id="mgSand" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#c7a67c" />
          <stop offset="1" stopColor="#e8d0ae" />
        </linearGradient>
        <linearGradient id="mgPlum" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#9a7cb4" />
          <stop offset="1" stopColor="#bda6d2" />
        </linearGradient>
        <linearGradient id="mgSage" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#84b499" />
          <stop offset="1" stopColor="#aed6bf" />
        </linearGradient>
        <linearGradient id="mgMint" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#8fbfa4" />
          <stop offset="1" stopColor="#bcdfc9" />
        </linearGradient>
        <filter id="mgShadow" x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="#3a3346" floodOpacity="0.15" />
        </filter>
      </defs>
      <g>
        {/* 自下而上绘制：左上米沙 → 右上紫汀 → 左下灰绿 → 右下米沙 → 底部紫 → 顶部薄荷压顶 */}
        {/* animated 时逐块错峰淡入拼合（只动画 opacity，不触碰 transform 属性，避免几何错位） */}
        <rect className="mosaic-mark__block" style={{ animationDelay: "0ms" }} x="-72.1" y="-72.1" width="144.3" height="144.3" rx="54.8" fill="url(#mgSand)" transform="translate(153.9 224.3) rotate(-17.3)" filter="url(#mgShadow)" />
        <rect className="mosaic-mark__block" style={{ animationDelay: "60ms" }} x="-72.3" y="-72.3" width="144.6" height="144.6" rx="54.9" fill="url(#mgPlum)" transform="translate(357.9 229.4) rotate(11)" filter="url(#mgShadow)" />
        <rect className="mosaic-mark__block" style={{ animationDelay: "120ms" }} x="-61.1" y="-61.1" width="122.3" height="122.3" rx="46.5" fill="url(#mgSage)" transform="translate(153.9 345.5) rotate(7.2)" filter="url(#mgShadow)" />
        <rect className="mosaic-mark__block" style={{ animationDelay: "180ms" }} x="-57.6" y="-57.6" width="115.2" height="115.2" rx="43.8" fill="url(#mgSand)" transform="translate(349.8 350.4) rotate(3.5)" filter="url(#mgShadow)" />
        <rect className="mosaic-mark__block" style={{ animationDelay: "240ms" }} x="-64.4" y="-64.4" width="128.8" height="128.8" rx="48.9" fill="url(#mgPlum)" transform="translate(244.4 394.5) rotate(-34.7)" filter="url(#mgShadow)" />
        <rect className="mosaic-mark__block" style={{ animationDelay: "300ms" }} x="-84.8" y="-84.8" width="169.7" height="169.7" rx="64.5" fill="url(#mgMint)" transform="translate(253.1 146.5) rotate(-5.9)" filter="url(#mgShadow)" />
      </g>
    </svg>
  );
}
