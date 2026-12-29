"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon, SparklesIcon } from "lucide-react";
import type { TrendQuery, TrendReport, Trends, TrendTotals } from "@maple/shared";
import { api, toErrorMessage } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { shiftDay, formatDayShort } from "./journal-day";
import { Remember } from "./growth-editor";

const metrics = { rate: "完成率", done: "完成待办", logs: "日志天数", checkins: "打卡天数" };
type Metric = keyof typeof metrics;
function value(point: TrendTotals, metric: Metric) {
  return metric === "rate" ? point.total ? Math.round(point.done / point.total * 100) : null : point[metric];
}
function label(n: number | null, metric: Metric) {
  return n === null ? "—" : n + (metric === "rate" ? "%" : "");
}
const path = "/journal/review?view=trends";

export function TrendPanel({ initial, span }: { initial: Trends; span: TrendQuery["span"] }) {
  const { current, previous, weeks, start, end, latest, observations, ai } = initial;
  const [metric, setMetric] = useState<Metric>("rate");
  const [index, setIndex] = useState(weeks.length - 1);
  const [report, setReport] = useState<TrendReport>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const week = weeks[index];
  const count = weeks.filter((w) => w.total || w.logs || w.checkins || w.adopted || w.summary).length;
  const max = metric === "rate" ? 100 : Math.max(1, ...weeks.map((w) => value(w, metric) ?? 0));
  const offset = weeks.length * 7;
  const next = shiftDay(end, offset);
  const link = (date: string) => path + "&span=" + span + "&end=" + date;
  async function generate() {
    if (!window.confirm("将两个周期的统计、所选周期的周摘要、重复待办及已授权的经验和目标发给默认模型。分析只在当前页面显示，可手动保存想保留的经验。")) return;
    setPending(true);
    setError("");
    try {
      setReport(await api.post<TrendReport>("/journal/reviews/trends", { span, end }));
    } catch (e) { setError(toErrorMessage(e)); }
    finally { setPending(false); }
  }

  return (
    <div className="space-y-5">
      <section className="glass-panel p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <Button asChild variant="ghost" size="icon-sm"><Link href={link(shiftDay(end, -offset))} aria-label="前一周期"><ChevronLeftIcon /></Link></Button>
            <h2 className="font-serif text-sm font-semibold tabular-nums sm:text-lg">{start} — {end}</h2>
            {end < latest && <Button asChild variant="ghost" size="icon-sm"><Link href={link(next < latest ? next : latest)} aria-label="后一周期"><ChevronRightIcon /></Link></Button>}
          </div>
          <div className="flex items-center gap-1">
            {end < latest && <Button asChild size="sm" variant="ghost"><Link href={link(latest)}>回到最近</Link></Button>}
            {["4", "8", "12"].map((n) => <Button key={n} asChild size="sm" variant={span === n ? "default" : "ghost"}>
              <Link href={path + "&span=" + n + "&end=" + end}>{n} 周</Link>
            </Button>)}
          </div>
        </div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">仅统计完整周，{weeks.length} 周中有 {count} 周留下记录。下方与 {shiftDay(start, -offset)} 至 {shiftDay(start, -1)} 对比。</p>
        <div className="my-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(Object.keys(metrics) as Metric[]).map((key) => {
            const a = value(current, key);
            const b = value(previous, key);
            const diff = a === null || b === null ? null : a - b;
            return (
              <button key={key} type="button" aria-pressed={key === metric} onClick={() => setMetric(key)}
                className={cn("rounded-xl border px-3 py-3 text-left text-xs transition-colors hover:bg-accent",
                  metric === key ? "border-primary/40 bg-primary/10" : "border-transparent bg-muted/50")}>
                {metrics[key]}
                <strong className="my-1 block font-serif text-2xl tabular-nums">{label(a, key)}</strong>
                <span className="text-muted-foreground">上期 {label(b, key)}{diff !== null && diff !== 0 && " · " + (diff > 0 ? "+" : "") + diff + (key === "rate" ? " 个百分点" : "")}</span>
              </button>
            );
          })}
        </div>
        <div className="overflow-x-auto pb-2">
          <div className="flex gap-1" style={{ minWidth: weeks.length * 49 }}>
            {weeks.map((w, i) => {
              const n = value(w, metric);
              return (
                <button key={w.start} type="button" className="group flex flex-1 flex-col items-center gap-2 text-xs tabular-nums"
                  aria-pressed={index === i} onClick={() => setIndex(i)} aria-label={w.start + " 当周" + metrics[metric] + label(n, metric)}>
                  <span className="flex h-36 w-full flex-col items-center justify-end gap-1 border-b">
                    {label(n, metric)}
                    <span className={cn("w-2/3 max-w-14 rounded-t-md transition-all group-hover:bg-primary/80", index === i ? "bg-primary" : "bg-primary/35")}
                      style={{ height: n ? Math.max(3, n / max * 114) : 1 }} />
                  </span>
                  <span className={index === i ? "font-semibold text-primary" : "text-muted-foreground"}>{w.start.slice(5).replace("-", "/")}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div aria-live="polite" className="mt-3 rounded-xl bg-muted/65 p-4 text-sm leading-relaxed">
          <Link className="font-medium text-primary hover:underline" href={"/journal/review?day=" + week.start}>{formatDayShort(week.start)} 当周 ↗</Link>
          <p className="mt-1">{week.total ? `完成 ${week.done}/${week.total} 项待办` : "没有待办"} · 日志 {week.logs} 天 · 打卡 {week.checkins} 天</p>
          {week.summary && <p className="mt-2 wrap-anywhere text-muted-foreground">{week.summary}</p>}
        </div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">按计划日期和当前勾选状态统计，无待办时完成率显示为 —。本期采纳安排 {current.adopted} 项，完成 {current.followed} 项，已移除 {current.removed} 项。</p>
      </section>
      <section className="glass-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-lg font-semibold">跨周观察</h2>
          {ai === "ready" && <Button size="sm" disabled={pending || count < 2} onClick={generate}>
            <SparklesIcon />{pending ? "分析中…" : report ? "重新分析" : "AI 跨周分析"}
          </Button>}
          {ai === "unconfigured" && <Link href="/settings/ai" className="text-sm text-primary">设置默认对话模型 ↗</Link>}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        {report && <p className="mt-3 text-sm leading-7 wrap-anywhere">{report.summary}</p>}
        {!report && !observations.length && <p className="mt-3 text-sm text-muted-foreground">
          {count < 2 ? "至少需要两个有记录的完整周才能分析变化。可以切换到更长的时间范围。" : "暂未发现反复未勾选的同名待办，也没有足够的样本比较不同任务量的完成率。"}
        </p>}
        {[...(report?.insights ?? []), ...observations].map((item, i) => (
          <article key={i} className="mt-4 border-t pt-4 text-sm leading-7 wrap-anywhere">
            <h3 className="font-medium">{i < (report?.insights.length ?? 0) && "AI · "}{item.title}</h3>
            <p className="my-1 text-muted-foreground">{item.detail}</p>
            <div className="flex flex-wrap gap-x-3 text-xs text-primary">
              {item.weeks.map((w) => <Link key={w} href={"/journal/review?day=" + w}>{formatDayShort(w)} 当周 ↗</Link>)}
            </div>
            <Remember title={item.title} body={item.detail} source="trend" weeks={item.weeks} />
          </article>
        ))}
      </section>
    </div>
  );
}
