"use client";

import { ServerIcon } from "lucide-react";
import { siDeepseek, siMinimax, siQwen } from "simple-icons";

import { cn } from "@/lib/utils";

/**
 * LLM 供应商品牌图标。
 *
 * 矢量数据与官方品牌色都取自 simple-icons（随包离线分发，不引运行时外链）：
 * 图标在胶囊里就是唯一的厂商线索，各家官网色（MiniMax 粉 / DeepSeek 蓝 /
 * 千问紫）都是中等明度饱和色，亮暗主题下直接可用，不再随文字色走单色剪影。
 *
 * openai_compatible 是用户自建端点，未必真是 OpenAI —— 没有品牌色可给，
 * 用跟随文字色的通用服务器图标；其官方 knot 也已被品牌方要求从 simple-icons 下架。
 */
const PROVIDER_ICONS: Record<string, { title: string; path: string; hex: string }> = {
  minimax: { title: siMinimax.title, path: siMinimax.path, hex: siMinimax.hex },
  deepseek: { title: siDeepseek.title, path: siDeepseek.path, hex: siDeepseek.hex },
  qianwen: { title: siQwen.title, path: siQwen.path, hex: siQwen.hex },
};

export function ProviderLogo({
  provider,
  className,
}: {
  /** LlmProvider 的值；未知供应商回落到通用图标 */
  provider: string | null | undefined;
  className?: string;
}) {
  const icon = provider ? PROVIDER_ICONS[provider] : undefined;
  if (!icon) {
    return <ServerIcon className={cn("size-3.5 shrink-0", className)} aria-hidden />;
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill={`#${icon.hex}`}
      role="img"
      aria-label={icon.title}
      className={cn("size-3.5 shrink-0", className)}
    >
      <path d={icon.path} />
    </svg>
  );
}
