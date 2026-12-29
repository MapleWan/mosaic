"use client";

import * as React from "react";
import Link from "next/link";
import {
  BrainIcon,
  ChartPieIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ScrollTextIcon,
  WrenchIcon,
} from "lucide-react";
import type { AssetStatsDto } from "@maple/shared";

import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { assetListHref } from "./asset-query";

const ACTIVE_LINKS = [
  { section: "memory", label: "记忆", key: "activeMemories", icon: BrainIcon, color: "bg-primary/10 text-primary" },
  { section: "rule", label: "规则", key: "activeRules", icon: ScrollTextIcon, color: "bg-chart-3/12 text-chart-3" },
  { section: "skill", label: "技能", key: "activeSkills", icon: WrenchIcon, color: "bg-chart-4/12 text-chart-4" },
] as const;

export function AssetStats({ stats }: { stats: AssetStatsDto }) {
  const [expanded, setExpanded] = React.useState(false);
  const panelId = React.useId();
  const rate = Number.isFinite(stats.confirmRate) ? Math.max(0, Math.min(1, stats.confirmRate)) : 0;
  const percent = Math.round(rate * 100);
  const counts = [
    { label: "已确认", value: stats.totalConfirmed, color: "text-primary" },
    { label: "待确认", value: stats.pendingCount, color: "text-amber-500" },
    { label: "已归档", value: stats.totalDiscarded, color: "text-muted-foreground/45" },
  ];
  const stale = stats.totalCaptured - stats.totalConfirmed - stats.pendingCount - stats.totalDiscarded;
  if (stale > 0) counts.push({ label: "已过期", value: stale, color: "text-destructive" });

  return (
    <aside aria-label="资产统计" className="glass-panel min-w-0 lg:sticky lg:top-22 lg:order-last">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}
        className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
      >
        <ChartPieIcon className="size-4 text-primary" aria-hidden />
        资产概览
        <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">
          确认率 {percent}%
        </span>
        <ChevronDownIcon className={cn("size-4 transition-transform", expanded && "rotate-180")} aria-hidden />
      </button>

      <div id={panelId} className={cn("px-5 pb-4 lg:block lg:pt-5", !expanded && "hidden")}>
        <div className="hidden items-center justify-between lg:flex">
          <h2 className="font-semibold">资产概览</h2>
          <span className="text-xs text-muted-foreground">共 {formatNumber(stats.totalCaptured)} 条</span>
        </div>
        <div className="grid gap-x-8 sm:grid-cols-2 lg:block">
          <div className="flex items-center justify-center gap-6 py-4 lg:py-6">
            <div
              className="relative grid size-26 shrink-0 place-items-center"
              role="progressbar"
              aria-label="确认率"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="8" aria-hidden>
                <circle cx="50" cy="50" r="45" className="stroke-primary/10" />
                {counts.map(({ label, value, color }, index) => {
                  if (!value || !stats.totalCaptured) return null;
                  const offset = counts.slice(0, index).reduce((sum, item) => sum + item.value, 0);
                  return (
                    <circle
                      key={label}
                      cx="50"
                      cy="50"
                      r="45"
                      pathLength={stats.totalCaptured}
                      stroke="currentColor"
                      strokeDasharray={`${value} ${stats.totalCaptured}`}
                      strokeDashoffset={-offset}
                      className={color}
                    />
                  );
                })}
              </svg>
              <div className="text-center">
                <p className="text-[1.45rem] leading-tight font-semibold tracking-tight tabular-nums">
                  {percent}<span className="text-sm">%</span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">确认率</p>
              </div>
            </div>
            <dl className="min-w-0 flex-1 space-y-3 text-[0.8125rem]">
              {counts.map(({ label, value, color }) => (
                <div key={label} className="flex items-center justify-between gap-1">
                  <dt className="flex items-center gap-2 text-muted-foreground">
                    <span className={cn("size-2 rounded-full bg-current", color)} aria-hidden />
                    {label}
                  </dt>
                  <dd className="font-medium tabular-nums">{formatNumber(value)}</dd>
                </div>
              ))}
              <div className="flex justify-between text-muted-foreground lg:hidden">
                <dt>合计</dt>
                <dd className="tabular-nums">{formatNumber(stats.totalCaptured)}</dd>
              </div>
            </dl>
          </div>

          <div className="border-t border-border/70 pt-4 sm:border-t-0 sm:pt-2 lg:border-t lg:pt-5">
            <h3 className="mb-2 text-sm font-medium">生效资产</h3>
            {ACTIVE_LINKS.map(({ section, label, key, icon: Icon, color }) => (
              <Link
                key={section}
                href={assetListHref(section, { status: "active" })}
                className="group -mx-2 flex items-center gap-2.5 rounded-lg p-2 text-sm transition-colors outline-none hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className={cn("grid size-8 place-items-center rounded-lg", color)}>
                  <Icon aria-hidden className="size-4" />
                </span>
                {label}
                <span className="ml-auto font-medium tabular-nums">{formatNumber(stats[key])}</span>
                <ChevronRightIcon className="size-4 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
              </Link>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
