"use client"

import { Toaster as Sonner, type ToasterProps } from "sonner"

import { useTheme } from "@/components/theme/theme-provider"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  // 自研主题系统：直接给出已解析的亮暗，不依赖 next-themes
  const { resolvedMode } = useTheme()

  return (
    <Sonner
      theme={resolvedMode as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          // 主题色薄膜（primary 12%）叠在 55% 透明的 popover 底上：比实色浮层更透，又带一点主题色；
          // 混色走 sRGB（OKLCH 里跟 transparent 混会把色相拽向暖黄）
          toast:
            "cn-toast !rounded-xl !border-primary/20 !bg-[color-mix(in_srgb,var(--primary)_12%,color-mix(in_srgb,var(--popover)_55%,transparent))] !text-popover-foreground !shadow-lg !backdrop-blur-xl !backdrop-saturate-150",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
