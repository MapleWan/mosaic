"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { GrowthDataSchema, goalValue, type GrowthData, type GrowthRecord } from "@maple/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { api, toErrorMessage } from "@/lib/api/client";
import { shiftDay } from "./journal-day";

const endpoint = "/journal/reviews/growth";
const field = "mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm font-normal";
const names = { memory: "成长记忆", goal: "目标", decision: "决策" };

export function GrowthEditor({ record, initial, today, mode = "edit", children }: {
  record?: GrowthRecord;
  initial: GrowthData;
  today?: string;
  mode?: "edit" | "progress" | "review" | "delete";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const deleting = mode === "delete";
  const title = mode === "progress" ? "更新进度" : mode === "review" ? "决策回访" :
    (deleting ? "删除" : record ? "编辑" : "新增") + names[initial.kind];

  function read(form: FormData): GrowthData {
    const get = (key: string) => String(form.get(key) ?? "").trim();
    const common = { title: get("title"), share: form.has("share") };
    if (initial.kind === "memory") return { ...initial, ...common, body: get("body") };
    if (initial.kind === "goal") {
      if (mode === "progress") return { ...initial, updates: [...initial.updates,
        { day: today!, value: Number(get("value")), note: get("note") }] };
      return { ...initial, ...common, target: Number(get("target")), deadline: get("deadline"), unit: get("unit") };
    }
    if (mode === "review") return { ...initial, result: {
      day: initial.result?.day ?? today!, verdict: get("verdict") as "met" | "partial" | "missed",
      outcome: get("outcome"), lesson: get("lesson"),
    } };
    return { ...initial, title: common.title, reason: get("reason"), expected: get("expected"), risk: get("risk"), reviewDay: get("reviewDay") };
  }

  async function submit(form: FormData) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (deleting && record) {
        await api.delete(endpoint + "/" + record.id + "?version=" + record.version);
      } else {
        const result = GrowthDataSchema.safeParse(read(form));
        if (!result.success) throw new Error("请检查必填内容、数字范围和日期。每个目标最多可记录 500 次进度。");
        if (record) await api.put(endpoint + "/" + record.id, { version: record.version, data: result.data });
        else await api.post(endpoint, result.data);
      }
      setOpen(false);
      toast.success(deleting ? "已删除" : names[initial.kind] + "已保存");
      router.refresh();
    } catch (e) { setError(toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  function input(name: string, label: string, value: string | number, type = "text", max = 160) {
    return <label className="block">{label}
      <input required name={name} type={type} className={field} defaultValue={value}
        maxLength={max} min={type === "number" ? name === "target" ? 1 : 0 : undefined}
        max={type === "number" ? 1000000 : undefined} />
    </label>;
  }
  function area(name: string, label: string, value = "") {
    return <label className="block">{label}
      <textarea className={field} name={name} required={name !== "risk" && name !== "note"}
        maxLength={name === "note" ? 250 : 1200} rows={3} defaultValue={value} />
    </label>;
  }
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!busy) { setError(""); setOpen(value); } }}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="wrap-anywhere">{deleting ? "删除后无法恢复，包括这条记录的历史。" :
            mode === "progress" ? "填入当前累计值。填写更低的数值可以修正进度。" :
            mode === "review" ? "对照当时的预期写下实际结果。回访后会锁定原始决策。" :
            initial.kind === "memory" ? "可以把观察改写成适合自己的经验，再确认保存。" : "仅你自己可见。"}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4 text-sm" onSubmit={(e) => { e.preventDefault(); void submit(new FormData(e.currentTarget)); }}>
          {mode !== "edit" ? <strong className="wrap-anywhere">{initial.title}</strong> : input("title", initial.kind === "decision" ? "我决定做什么" : "标题", initial.title)}
          {mode === "edit" && initial.kind === "memory" && area("body", "经验或方法", initial.body)}
          {initial.kind === "goal" && (mode === "progress" ? <>
            {input("value", "累计完成（" + initial.unit + "）", goalValue(initial), "number")}
            {area("note", "这次做了什么（可选）")}
          </> : mode === "edit" && <>
            <div className="grid grid-cols-2 gap-3">{input("target", "目标值", initial.target, "number")}{input("unit", "单位", initial.unit, "text", 16)}</div>
            {input("deadline", "截止日期", initial.deadline, "date")}
          </>)}
          {initial.kind === "decision" && (mode === "review" ? <>
            <p className="rounded-lg bg-muted p-3 wrap-anywhere">当初的预期 · {initial.expected}</p>
            <label className="block">与预期相比
              <select className={field} name="verdict" defaultValue={initial.result?.verdict ?? "partial"}>
                <option value="met">达到预期</option><option value="partial">部分达到</option><option value="missed">未达预期</option>
              </select>
            </label>
            {area("outcome", "实际发生了什么", initial.result?.outcome)}
            {area("lesson", "下次会怎么做", initial.result?.lesson)}
          </> : mode === "edit" && <>
            {area("reason", "为什么这样决定", initial.reason)}
            {area("expected", "预期结果", initial.expected)}
            {area("risk", "风险（可选）", initial.risk)}
            {input("reviewDay", "回访日期", initial.reviewDay || shiftDay(today!, 30), "date")}
          </>)}
          {mode === "edit" && initial.kind !== "decision" && (
            <label className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <input className="mt-0.5 accent-primary" type="checkbox" name="share" defaultChecked={initial.share} />
              允许 AI 复盘和每日记录管家制定计划时，将这条{initial.kind === "goal" ? "目标与进度（不含备注）" : "经验"}发给所用模型
            </label>
          )}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>取消</Button>
            <Button type="submit" disabled={busy} variant={deleting ? "destructive" : "default"}>{busy ? "处理中…" : deleting ? "确认删除" : "确认保存"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Remember({ title, body, source, weeks = [] }: {
  title: string; body: string; source: "week" | "trend" | "decision"; weeks?: string[];
}) {
  return <GrowthEditor initial={{ kind: "memory", title, body, source, weeks, share: false }}>
    <Button size="xs" variant="ghost" className="mt-2 text-primary">存为成长记忆</Button>
  </GrowthEditor>;
}
