"use client";

import { useEffect, useState } from "react";
import {
  MAX_LINK_TARGETS, PERSONAL_TYPES, PERSONAL_TYPE_NAMES, refKey,
  type PersonalItem, type PersonalRef, type PersonalResults, type PersonalType,
} from "@maple/shared";
import { CalendarDaysIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, LoaderCircleIcon, SearchIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toErrorMessage } from "@/lib/api/client";
import { searchRecords } from "@/lib/api/personal-knowledge";
import { cn } from "@/lib/utils";
import { RecordRow } from "./record-row";

type PickerProps = {
  title: string;
  action: string;
  excluded: PersonalRef[];
  limit?: number;
  onClose: () => void;
  onConfirm: (items: PersonalItem[]) => Promise<void>;
};

/** 每次打开重新挂载。日期、类型、关键词和分页可同时使用，已选记录跨筛选保留。 */
export function RecordPicker({
  title, action, excluded, limit = MAX_LINK_TARGETS, onClose, onConfirm,
}: PickerProps) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState<PersonalType | undefined>();
  const [dates, setDates] = useState(false);
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<PersonalItem[]>([]);
  const [result, setResult] = useState<PersonalResults>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const invalid = Boolean(from && through && from > through);

  useEffect(() => {
    setResult(undefined);
    setError("");
    if (invalid) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchRecords({ q: query.trim(), type, from, through, page }, controller.signal)
        .then((res) => { if (!controller.signal.aborted) setResult(res); })
        .catch((e) => { if (!controller.signal.aborted) setError(toErrorMessage(e)); });
    }, query ? 220 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, type, from, through, page, retry, invalid]);

  const blocked = new Set(excluded.map(refKey));
  const checked = new Set(selected.map(refKey));
  const available = result?.items.filter((item) => !blocked.has(refKey(item))) ?? [];
  const notSelected = available.filter((item) => !checked.has(refKey(item)));
  function toggle(item: PersonalItem) {
    const key = refKey(item);
    setSelected((prev) => checked.has(key) ? prev.filter((x) => refKey(x) !== key) : [...prev, item]);
  }
  function clearDates() {
    setFrom(""); setThrough(""); setPage(1);
  }
  async function save() {
    if (saving || !selected.length) return;
    setSaving(true);
    setError("");
    try { await onConfirm(selected); onClose(); }
    catch (e) { setError(toErrorMessage(e)); }
    finally { setSaving(false); }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] min-h-0 flex-col gap-3 overflow-hidden p-4 sm:max-w-xl sm:p-5" showCloseButton={!saving}>
        <DialogHeader className="pr-7">
          <DialogTitle className="font-serif text-xl">{title}</DialogTitle>
          <DialogDescription className="text-xs">仅搜索自己的记录。可跨日期和类型多选。</DialogDescription>
        </DialogHeader>
        <div className="space-y-2.5">
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <SearchIcon aria-hidden className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input type="search" maxLength={100} className="h-9 pl-9" value={query}
                onChange={(e) => { setQuery(e.target.value); setPage(1); }}
                placeholder="搜索标题或正文" aria-label="搜索标题或正文" />
            </div>
            <Button type="button" variant={dates ? "secondary" : "outline"} className="h-9"
              aria-expanded={dates} onClick={() => { if (dates) clearDates(); setDates(!dates); }}>
              <CalendarDaysIcon />日期
            </Button>
          </div>
          {dates && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <label className="min-w-0 flex-1">起始日<Input type="date" className="mt-1" value={from}
              max={through || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></label>
            <label className="min-w-0 flex-1">截止日<Input type="date" className="mt-1" value={through}
              min={from || undefined} onChange={(e) => { setThrough(e.target.value); setPage(1); }} /></label>
            {(from || through) && <Button type="button" size="xs" variant="ghost" onClick={clearDates}>清除日期</Button>}
          </div>}
          <div className="flex flex-wrap gap-1" role="group" aria-label="内容类型">
            {([undefined, ...PERSONAL_TYPES]).map((value) => (
              <button type="button" key={value ?? "all"} aria-pressed={type === value}
                className="rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary sm:px-3"
                onClick={() => { setType(value); setPage(1); }}>
                {value ? PERSONAL_TYPE_NAMES[value] : "全部"}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-y py-1" key={page}>
          {invalid ? <p className="py-6 text-center text-sm text-destructive">起始日不能晚于截止日</p>
            : !result && !error ? <div className="grid min-h-28 place-content-center"><LoaderCircleIcon className="size-5 animate-spin text-muted-foreground" aria-label="查找中" /></div>
            : !available.length && !error ? <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                {result?.items.length ? "本页没有其他可选记录" : "没有找到记录，试试其他关键词或日期"}
              </p> : null}
          {available.map((item) => {
            const key = refKey(item);
            const active = checked.has(key);
            return <button key={key} type="button" disabled={saving || (!active && selected.length >= limit)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2.5 hover:bg-muted/60 aria-pressed:bg-primary/5 disabled:opacity-50"
              aria-pressed={active} onClick={() => toggle(item)}>
              <RecordRow item={item} />
              <span className={cn("grid size-4 shrink-0 place-items-center rounded border", active ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50")}>
                {active && <CheckIcon className="size-3" aria-hidden />}
              </span>
            </button>;
          })}
        </div>
        {selected.length > 0 && <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
          {selected.map((item) => (
            <button key={refKey(item)} type="button" onClick={() => toggle(item)} disabled={saving}
              aria-label={"取消选择 " + item.title} className="inline-flex max-w-40 items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs text-primary">
              <span className="truncate">{item.title}</span><XIcon className="size-3 shrink-0" />
            </button>
          ))}
        </div>}
        {error && <div className="text-sm text-destructive" role="alert">{error}
          {!result && <Button variant="link" type="button" onClick={() => setRetry(retry + 1)}>重新加载</Button>}
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            {available.length > 1 && <Button size="xs" variant="ghost" type="button"
              disabled={saving || !notSelected.length || selected.length >= limit}
              onClick={() => setSelected([...selected, ...notSelected].slice(0, limit))}>选本页</Button>}
            {(page > 1 || result?.hasMore) && <>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="上一页" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeftIcon /></Button>
              <span>{page}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="下一页" disabled={!result?.hasMore} onClick={() => setPage(page + 1)}><ChevronRightIcon /></Button>
            </>}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
            <Button type="button" onClick={save} disabled={saving || !selected.length}>
              {saving && <LoaderCircleIcon className="animate-spin" />}{action}{selected.length > 0 && `（${selected.length}）`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
