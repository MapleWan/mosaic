"use client";

import type { ReactNode } from "react";
import { BrainIcon, CheckCircle2Icon, InboxIcon, ScrollTextIcon, WrenchIcon } from "lucide-react";

import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AssetStatsDto } from "@maple/shared";

type AssetStatsProps = {
  stats: AssetStatsDto;
};

function StatCell({
  icon,
  label,
  value,
  hint,
  tone = "default",
}: {
  icon: ReactNode;
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "accent";
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        aria-hidden
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-[var(--radius-md)]",
          tone === "accent" ? "bg-primary/12 text-primary" : "bg-accent text-accent-foreground",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p className="font-serif text-xl leading-none font-semibold tracking-tight tabular-nums">
          {value}
        </p>
        <p className="mt-1 text-xs font-medium text-foreground/80">{label}</p>
        {hint ? <p className="mt-0.5 text-[0.7rem] text-muted-foreground">{hint}</p> : null}
      </div>
    </div>
  );
}

/**
 * 资产统计摘要：确认率独占一行 + 各类生效资产计数 + 待审数。
 *
 * 确认率用一条通栏进度条把「已确认 / 总捕获」的比例可视化（自占一整行，
 * 避免与 4 个计数格挤在同一栅格里导致最后一个计数格孤行）；
 * 其余为等宽计数格。数据由服务端页面传入（getStats），本组件只负责展示，不自行取数。
 */
export function AssetStats({ stats }: AssetStatsProps) {
  const rate = Number.isFinite(stats.confirmRate)
    ? Math.max(0, Math.min(1, stats.confirmRate))
    : 0;
  const percent = Math.round(rate * 100);

  return (
    <section aria-label="资产统计" className="glass-panel p-5 sm:p-6">
      {/* 确认率：独占一行 ——— 标题 + 大号百分比 + 计数明细 + 通栏进度条 */}
      <div>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">收件箱确认率</p>
            <p className="mt-1.5 font-serif text-[2rem] leading-none font-semibold tracking-tight tabular-nums">
              {percent}
              <span className="ml-0.5 font-sans text-base font-medium text-muted-foreground">%</span>
            </p>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            已确认 {formatNumber(stats.totalConfirmed)} · 丢弃 {formatNumber(stats.totalDiscarded)} ·
            共捕获 {formatNumber(stats.totalCaptured)}
          </p>
        </div>
        <div
          className="mt-4 h-2 w-full overflow-hidden rounded-full bg-foreground/8"
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="收件箱确认率"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>

      {/* 计数格：待审 + 三类生效资产，等宽四格（窄屏两格一行） */}
      <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-border/60 pt-5 sm:grid-cols-4">
        <StatCell
          icon={<InboxIcon className="size-4" />}
          label="待审记忆"
          value={formatNumber(stats.pendingCount)}
          hint="收件箱待处理"
          tone={stats.pendingCount > 0 ? "accent" : "default"}
        />
        <StatCell
          icon={<BrainIcon className="size-4" />}
          label="生效记忆"
          value={formatNumber(stats.activeMemories)}
        />
        <StatCell
          icon={<ScrollTextIcon className="size-4" />}
          label="生效规则"
          value={formatNumber(stats.activeRules)}
        />
        <StatCell
          icon={<WrenchIcon className="size-4" />}
          label="生效技能"
          value={formatNumber(stats.activeSkills)}
        />
      </div>

      <p className="mt-5 flex items-center gap-1.5 border-t border-border/60 pt-4 text-xs text-muted-foreground">
        <CheckCircle2Icon className="size-3.5 shrink-0" aria-hidden />
        在收件箱确认或丢弃 agent 捕获的记忆，生效资产会通过 mosaic CLI 同步给你的编码助手。
      </p>
    </section>
  );
}
