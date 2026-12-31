import { goalValue, type GrowthData, type GrowthList } from "@maple/shared";
import { PlusIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { CountScope, ReferenceButton } from "@/components/knowledge/reference-panel";
import { formatDate } from "@/lib/format";
import { GrowthEditor, Remember } from "./growth-editor";
import { formatDayLabel, shiftDay } from "./journal-day";

const labels = { goal: "目标", decision: "决策", memory: "成长记忆" };
const descriptions = {
  goal: "定一个可衡量的目标，每次更新累计值，看看自己走了多远。",
  decision: "写下做决定时的理由和预期。到了回访日，周复盘首页会提醒你对照结果。",
  memory: "从周复盘、跨周洞察或决策回访中保存经验，可手动关联文章、日志和便笺。勾选授权后，AI 复盘可参考最近 8 条经验和 5 个进行中的目标。",
};
const verdict = { met: "达到预期", partial: "部分达到", missed: "未达预期" };
const sources = { manual: "手动记录", decision: "决策回访", week: "周复盘", trend: "跨周洞察" };

export function GrowthPanel({ initial, kind }: { initial: GrowthList; kind: GrowthData["kind"] }) {
  const { today } = initial;
  const blank: Record<typeof kind, GrowthData> = {
    goal: { kind: "goal", title: "", target: 10, unit: "次", deadline: shiftDay(today, 30), share: false, updates: [] },
    memory: { kind: "memory", title: "", body: "", source: "manual", weeks: [], share: false },
    decision: { kind: "decision", title: "", reason: "", expected: "", risk: "", reviewDay: shiftDay(today, 30), result: null },
  };
  function rank(data: GrowthData) {
    if (data.kind === "decision") return data.result ? "z" : data.reviewDay;
    if (data.kind === "goal") return goalValue(data) >= data.target ? "z" : data.deadline;
    return "";
  }
  const records = initial.records.filter((r) => r.data.kind === kind)
    .sort((a, b) => rank(a.data).localeCompare(rank(b.data)));
  const panel = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">{descriptions[kind]}</p>
        <GrowthEditor initial={blank[kind]} today={today}><Button><PlusIcon />新增{labels[kind]}</Button></GrowthEditor>
      </div>
      {!records.length && (
        <div className="glass-panel px-5 py-12 text-center">
          <h2 className="font-serif text-xl font-medium">还没有{labels[kind]}</h2>
          <p className="mt-3 text-sm text-muted-foreground">{kind === "goal" ? "比如，月底前完成 8 次跑步。" :
            kind === "decision" ? "比如，先试行两周无会议上午，再看能否更专注地写作。" : "留下一条亲自试过、以后还想用的方法。"}</p>
        </div>
      )}
      {records.map((record) => {
        const data = record.data;
        const props = { record, initial: data, today };
        return (
          <article key={record.id + record.version} id={data.kind === "memory" ? "memory-" + record.id : undefined}
            className="glass-panel scroll-mt-28 space-y-4 p-5 text-sm leading-relaxed wrap-anywhere target:ring-2 target:ring-primary sm:p-6">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">{formatDate(record.createdAt)} · {data.kind === "memory" ? sources[data.source] : "建立"}
                  {data.kind !== "decision" && data.share && " · 已允许 AI 参考"}</p>
                <h2 className="mt-1 font-serif text-lg font-semibold">{data.title}</h2>
              </div>
              <div className="flex gap-1">
                {(data.kind !== "decision" || !data.result) && <GrowthEditor {...props}><Button variant="ghost" size="sm">编辑</Button></GrowthEditor>}
                <GrowthEditor {...props} mode="delete"><Button variant="ghost" size="icon-sm" aria-label={"删除" + data.title}><Trash2Icon /></Button></GrowthEditor>
              </div>
            </header>
            {data.kind === "goal" && <>
              <div>
                <div className="flex flex-wrap justify-between gap-2">
                  <strong className="text-primary">{goalValue(data)} / {data.target} {data.unit}</strong>
                  <span>{goalValue(data) >= data.target ? "已达成" : data.deadline < today ? "已逾期" : "进行中"} · {data.deadline} 截止</span>
                </div>
                <progress className="mt-2 h-2 w-full overflow-hidden rounded-full accent-primary" aria-label={data.title} max={data.target} value={Math.min(goalValue(data), data.target)} />
              </div>
              <GrowthEditor {...props} mode="progress"><Button size="sm">更新进度</Button></GrowthEditor>
              {!!data.updates.length && <details>
                <summary className="cursor-pointer text-muted-foreground">进度记录 · {data.updates.length} 次</summary>
                {[...data.updates].reverse().map((u, i) => <p key={i} className="mt-2 border-t pt-2">{u.day} · {u.value} {data.unit}　{u.note}</p>)}
              </details>}
            </>}
            {data.kind === "decision" && <>
              <dl className="grid grid-cols-[4em_1fr] gap-2 whitespace-pre-line">
                <dt className="text-muted-foreground">理由</dt><dd>{data.reason}</dd>
                <dt className="text-muted-foreground">预期</dt><dd>{data.expected}</dd>
                {data.risk && <><dt className="text-muted-foreground">风险</dt><dd>{data.risk}</dd></>}
              </dl>
              {data.result && <div className="space-y-2 rounded-xl bg-muted/70 p-4">
                <strong>{data.result.day} · {verdict[data.result.verdict]}</strong>
                <p>实际结果 · {data.result.outcome}</p>
                <p>下次行动 · {data.result.lesson}</p>
                <Remember title={data.title} body={data.result.lesson} source="decision" />
              </div>}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <span className="text-primary">{data.reviewDay} 回访{!data.result && data.reviewDay <= today && " · 已到期"}</span>
                <GrowthEditor {...props} mode="review"><Button size="sm" variant={data.result ? "outline" : "default"}>{data.result ? "编辑结果" : "记录结果"}</Button></GrowthEditor>
              </div>
            </>}
            {data.kind === "memory" && <>
              <p className="whitespace-pre-line">{data.body}</p>
              {!!data.weeks.length && <div className="flex flex-wrap gap-3 text-xs text-primary">
                {data.weeks.map((w) => <Link key={w} href={"/journal/review?day=" + w}>{formatDayLabel(w)} 当周 ↗</Link>)}
              </div>}
              <footer className="flex flex-wrap items-center gap-1 border-t border-border/60 pt-2 text-muted-foreground">
                <ReferenceButton source={{ type: "growth_memory", id: record.id }} label={data.title} />
              </footer>
            </>}
          </article>
        );
      })}
    </div>
  );
  return kind === "memory" ? <CountScope type="growth_memory">{panel}</CountScope> : panel;
}
