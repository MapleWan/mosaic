"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import {
  MAX_LINK_TARGETS, refKey, type LinkCounts, type PersonalItem,
  type PersonalLink, type PersonalRef, type PersonalType,
} from "@maple/shared";
import { Link2Icon, LockKeyholeIcon, PlusIcon, UnlinkIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toErrorMessage } from "@/lib/api/client";
import { addLinks, getLinkCounts, getLinks, LINKS_UPDATED, linksUpdated, unlink } from "@/lib/api/personal-knowledge";
import { cn } from "@/lib/utils";
import { RecordPicker } from "./record-picker";
import { RecordRow } from "./record-row";

const CountsContext = createContext<LinkCounts | undefined>(undefined);

// 整面便笺墙 / 成长列表共用一次计数查询，只有展开某张卡片才取详情。
export function CountScope({ type, children }: { type: PersonalType; children: ReactNode }) {
  const [counts, setCounts] = useState<LinkCounts>();
  useEffect(() => {
    let controller: AbortController;
    function load() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      getLinkCounts(type, signal)
        .then((value) => { if (!signal.aborted) setCounts(value); })
        .catch(() => { if (!signal.aborted) setCounts(undefined); });
    }
    load();
    window.addEventListener(LINKS_UPDATED, load);
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.removeEventListener(LINKS_UPDATED, load);
      window.removeEventListener("focus", load);
    };
  }, [type]);
  return <CountsContext.Provider value={counts}>{children}</CountsContext.Provider>;
}

export function ReferenceButton({ source, label, disabled }: {
  source: PersonalRef; label: string; disabled?: boolean;
}) {
  const counts = useContext(CountsContext);
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost" disabled={disabled} title="查看或添加关联">
          <Link2Icon aria-hidden />关联{counts && <span className="tabular-nums">{counts[source.id] ?? 0}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>个人关联</DialogTitle>
          <DialogDescription className="line-clamp-2 wrap-anywhere">{label}</DialogDescription>
        </DialogHeader>
        {open && <ReferencePanel source={source} dialog />}
      </DialogContent>
    </Dialog>
  );
}

function PrivacyLabel() {
  return <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
    <LockKeyholeIcon className="size-3" aria-hidden />仅自己可见
  </span>;
}

type PanelProps = {
  source: PersonalRef; editor?: boolean; dialog?: boolean;
};
export function ReferencePanel(props: PanelProps) {
  return <Links key={refKey(props.source)} {...props} />;
}

function Links({ source, editor, dialog }: PanelProps) {
  const { type, id } = source;
  const [links, setLinks] = useState<PersonalLink[]>();
  const [picking, setPicking] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getLinks({ type, id }, signal)
      .then((value) => { if (!signal.aborted) { setLinks(value.links); setError(""); } })
      .catch((e) => { if (!signal.aborted) setError(toErrorMessage(e)); });
    return () => controller.abort();
  }, [type, id, reload]);
  useEffect(() => {
    const refresh = () => setReload((n) => n + 1);
    window.addEventListener("focus", refresh);
    window.addEventListener(LINKS_UPDATED, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(LINKS_UPDATED, refresh);
    };
  }, []);

  async function remove(linkId: string) {
    setRemoving(true);
    try {
      await unlink(linkId);
      setLinks((prev) => prev?.filter((l) => l.id !== linkId));
      setConfirm(undefined);
      linksUpdated();
      toast.success("已解除双方的关联，原文保留");
    } catch (e) { toast.error(toErrorMessage(e)); }
    finally { setRemoving(false); }
  }

  return (
    <section className={cn("space-y-3", !dialog && (editor ? "mb-5 border-b pb-5" : "mt-9 rounded-2xl border bg-card/40 p-4 sm:p-5"))}
      aria-label="个人关联">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {!dialog && <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Link2Icon className="size-4 text-primary" aria-hidden />{editor ? "关联资料" : "个人关联"}
          </h3>}
          <PrivacyLabel />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <Button type="button" size="sm" variant="outline" disabled={removing || !links} onClick={() => setPicking(true)}>
            <PlusIcon aria-hidden />添加关联
          </Button>
        </div>
      </div>
      {error ? <div role="alert" className="text-xs text-destructive">{error}
        <Button type="button" size="xs" variant="link" onClick={() => setReload((n) => n + 1)}>重试</Button>
      </div> : !links ? <p className="text-xs text-muted-foreground">正在读取关联…</p>
        : !links.length && <p className="text-xs leading-5 text-muted-foreground">
          还没有关联。添加文章、日志、便笺或成长记忆后，可从两边互相跳转。
        </p>}
      {(["outgoing", "incoming"] as const).map((direction) => {
        const group = links?.filter((l) => l.direction === direction);
        if (!group?.length) return null;
        return (
          <div key={direction}>
            <h4 className="mb-1 text-xs font-medium text-muted-foreground">
              {direction === "incoming" ? "被引用" : "参考来源"} · {group.length}
            </h4>
            <ul className="divide-y divide-border/60">
              {group.map(({ item, id: linkId }) => (
                <li key={linkId } className="flex flex-wrap items-center gap-x-2 py-1">
                  <a href={item.href} target={editor || dialog ? "_blank" : undefined} rel="noreferrer"
                    className="flex min-w-0 flex-1 rounded-lg py-1.5 pr-1 hover:bg-muted/50 hover:text-primary">
                    <RecordRow item={item} compact={editor} />
                  </a>
                  {confirm === linkId ? <div className="flex w-full flex-wrap items-center justify-end gap-1 py-1">
                    <span className="mr-auto text-xs text-muted-foreground">解除双方关联？原文会保留。</span>
                    <Button type="button" variant="ghost" size="xs" disabled={removing} onClick={() => setConfirm(undefined)}>取消</Button>
                    <Button type="button" variant="destructive" size="xs" disabled={removing} onClick={() => remove(linkId)}>确认解除</Button>
                  </div> : <Button type="button" variant="ghost" size="icon-sm" aria-label={"解除关联 " + item.title}
                    title="解除关联" disabled={removing} onClick={() => setConfirm(linkId)}>
                    <UnlinkIcon className="text-muted-foreground" aria-hidden />
                  </Button>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {picking && <RecordPicker title="添加关联" action="关联" excluded={[source, ...(links ?? []).map((l) => l.item)]}
        onClose={() => setPicking(false)} onConfirm={async (targets) => {
          const result = await addLinks(source, targets);
          setLinks(result.links);
          linksUpdated();
          toast.success("已建立双向关联");
        }} />}
    </section>
  );
}

// 新建文章没有持久 ID，先在宿主里保留选择，首次保存时与文章同一事务提交。
export function PendingReferences({ items, onChange, disabled }: {
  items: PersonalItem[]; onChange: (items: PersonalItem[]) => void; disabled: boolean;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <section className="mb-5 space-y-2 border-b pb-5" aria-label="关联资料">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Link2Icon className="size-4 text-primary" aria-hidden />关联资料
          <PrivacyLabel />
        </h3>
        <Button type="button" variant="outline" size="sm" disabled={disabled || items.length >= MAX_LINK_TARGETS}
          onClick={() => setPicking(true)}><PlusIcon aria-hidden />添加关联</Button>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">首次保存文章时建立双向关联，正文中不会插入链接。</p>
      {items.map((item) => <div className="flex items-center gap-2" key={refKey(item)}>
        <RecordRow item={item} compact />
        <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} aria-label={"取消关联 " + item.title}
          onClick={() => onChange(items.filter((i) => refKey(i) !== refKey(item)))}><XIcon /></Button>
      </div>)}
      {picking && <RecordPicker title="选择关联资料" action="选择" excluded={items} limit={MAX_LINK_TARGETS - items.length}
        onClose={() => setPicking(false)} onConfirm={async (selected) => onChange([...items, ...selected])} />}
    </section>
  );
}
