"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BrainIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FilterIcon,
  InboxIcon,
  ScrollTextIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { AssetDto, Paginated } from "@maple/shared";

import { EmptyState } from "@/components/post/empty-state";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  batchConfirm,
  confirmAsset,
  deleteAsset,
  discardAsset,
  promoteAsset,
  updateAsset,
} from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import { AssetEditor, type AssetEditorMode } from "./asset-editor";
import { SECTION_LABEL } from "./asset-meta";
import { assetListHref, assetParams, type AssetFilters, type AssetSection } from "./asset-query";
import { AssetToolbar } from "./asset-toolbar";
import { MemoryCard } from "./memory-card";
import { PromoteDialog } from "./promote-dialog";
import { SkillImportDialog } from "./skill-import-dialog";

type AssetListProps = {
  section: AssetSection;
  data: Paginated<AssetDto>;
  filters: AssetFilters;
};

const EMPTY_STATES = {
  inbox: { icon: InboxIcon, title: "暂无待确认的记忆", hint: "编码助手捕获的新记忆会出现在这里。" },
  memory: { icon: BrainIcon, title: "还没有记忆", hint: "编码助手捕获的记忆会先进入收件箱。" },
  rule: { icon: ScrollTextIcon, title: "还没有规则", hint: "可以手动新建规则，也可以将已生效的记忆晋升为规则。" },
  skill: { icon: WrenchIcon, title: "还没有技能", hint: "导入一个包含 SKILL.md 的 ZIP 压缩包或技能文件夹。" },
};

/** 收件箱和三类资产共用服务端列表，切换查询时由父级的 key 重置本页选择。 */
export function AssetList({ section, data, filters }: AssetListProps) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [action, setAction] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [editor, setEditor] = React.useState<{ asset: AssetDto; mode: AssetEditorMode } | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<AssetDto | null>(null);
  const [promoteTarget, setPromoteTarget] = React.useState<AssetDto | null>(null);

  const { items, page, totalPages, total } = data;
  const inbox = section === "inbox";
  const busy = pending || action !== null;
  const filtered = Boolean(filters.category || filters.scope || filters.status);
  const selectedIds = items.filter((item) => selected.has(item.id)).map((item) => item.id);
  const empty = EMPTY_STATES[section];
  const EmptyIcon = filtered ? FilterIcon : empty.icon;

  function toggle(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function filterBy(next: AssetFilters) {
    startTransition(() => router.replace(assetListHref(section, next)));
  }

  function changePage(next: number) {
    startTransition(() => router.push(assetListHref(section, filters, next)));
  }

  function refresh() {
    startTransition(() => router.refresh());
  }

  function afterCreate() {
    setCreating(false);
    // 新建内容可能不符合当前筛选。
    if (page !== 1 || filtered) filterBy({});
    else refresh();
  }

  function open(asset: AssetDto, mode: AssetEditorMode) {
    if (asset.type === "skill") {
      const params = assetParams(filters, page);
      router.push(`/assets/skills/${encodeURIComponent(asset.id)}${params.size ? `?${params}` : ""}`);
    } else {
      setEditor({ asset, mode });
    }
  }

  // 写请求成功后统一刷新服务端快照，让筛选、补位、总数与概览同步。
  async function runAction(id: string, execute: () => Promise<string>) {
    if (busy) return;
    setAction(id);
    try {
      const message = await execute();
      toast.success(message);
      setEditor(null);
      setDeleteTarget(null);
      setPromoteTarget(null);
      if (id === "batch") setSelected(new Set());
      else toggle(id, false);
      refresh();
    } catch (error) {
      toast.error(toErrorMessage(error, "操作失败，请稍后重试"));
    } finally {
      setAction(null);
    }
  }

  function confirm(asset: AssetDto) {
    return runAction(asset.id, async () => {
      await confirmAsset(asset.id);
      return "已确认，资产已生效";
    });
  }

  function discard(asset: AssetDto) {
    return runAction(asset.id, async () => {
      await discardAsset(asset.id);
      return "已丢弃，可在已归档列表中查看";
    });
  }

  return (
    <section
      aria-label={inbox ? "收件箱" : SECTION_LABEL[section]}
      aria-busy={busy}
      className="min-w-0 rounded-xl border border-border/80 bg-card/75 shadow-[var(--glass-shadow)]"
    >
      <AssetToolbar
        section={section}
        filters={filters}
        total={total}
        pageCount={items.length}
        selected={selectedIds.length}
        busy={busy}
        batching={action === "batch"}
        onToggleAll={(checked) => setSelected(new Set(checked ? items.map((item) => item.id) : []))}
        onBatchConfirm={() => runAction("batch", async () => {
          const { confirmed } = await batchConfirm(selectedIds);
          return confirmed === selectedIds.length
            ? `已确认 ${confirmed} 条`
            : `已确认 ${confirmed} 条，其余条目的状态已变化`;
        })}
        onFilter={filterBy}
        onRefresh={refresh}
        onCreate={() => setCreating(true)}
      />

      {items.length === 0 ? (
        <EmptyState
          className="border-0 bg-transparent py-16 sm:py-24"
          icon={<EmptyIcon className="size-5" />}
          title={filtered ? "没有符合条件的资产" : empty.title}
          description={filtered ? "试试其他筛选条件，或清除筛选查看全部。" : empty.hint}
          action={filtered ? (
            <Button variant="outline" onClick={() => filterBy({})} disabled={busy}>清除筛选</Button>
          ) : section === "inbox" || section === "memory" ? (
            <Button asChild variant="outline">
              <Link href={inbox ? "/assets/memories" : "/assets"}>
                {inbox ? "查看记忆" : "前往收件箱"}
                <ChevronRightIcon aria-hidden />
              </Link>
            </Button>
          ) : null}
        />
      ) : (
        <ul className="divide-y divide-border/75">
          {items.map((asset) => (
            <MemoryCard
              key={asset.id}
              asset={asset}
              busy={busy}
              selectable={inbox}
              selected={selected.has(asset.id)}
              onToggleSelect={toggle}
              onOpen={() => open(asset, "view")}
              onEdit={() => open(asset, "edit")}
              onConfirm={() => confirm(asset)}
              onDiscard={() => discard(asset)}
              onPromote={() => setPromoteTarget(asset)}
              onArchive={() => runAction(asset.id, async () => {
                await updateAsset(asset.id, { status: "archived" });
                return "已归档";
              })}
              onDelete={() => setDeleteTarget(asset)}
            />
          ))}
        </ul>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-3 border-t border-border/75 px-4 py-3 sm:px-5">
          <span className="text-xs text-muted-foreground tabular-nums">第 {page} / {totalPages} 页</span>
          <div className="flex gap-2">
            <Button variant="outline" disabled={page <= 1 || busy} onClick={() => changePage(page - 1)}>
              <ChevronLeftIcon aria-hidden />
              上一页
            </Button>
            <Button variant="outline" disabled={page >= totalPages || busy} onClick={() => changePage(page + 1)}>
              下一页
              <ChevronRightIcon aria-hidden />
            </Button>
          </div>
        </div>
      )}

      <AssetEditor
        asset={editor?.asset ?? null}
        initialMode={editor?.mode}
        createType={creating && section === "rule" ? "rule" : null}
        busy={busy}
        onClose={() => {
          setEditor(null);
          setCreating(false);
        }}
        onSaved={creating ? afterCreate : refresh}
        onConfirm={confirm}
        onDiscard={discard}
      />
      {section === "skill" && (
        <SkillImportDialog open={creating} onClose={() => setCreating(false)} onImported={afterCreate} />
      )}
      <PromoteDialog
        asset={promoteTarget}
        busy={busy}
        onConfirm={(asset) => runAction(asset.id, async () => {
          await promoteAsset(asset.id);
          return "已晋升为规则";
        })}
        onClose={() => setPromoteTarget(null)}
      />
      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => {
        if (!open && !busy) setDeleteTarget(null);
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia><Trash2Icon aria-hidden /></AlertDialogMedia>
            <AlertDialogTitle>删除这条{SECTION_LABEL[section]}？</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              「{deleteTarget?.title || "未命名"}」将被永久删除，此操作不可撤销。
              {deleteTarget?.status === "active" && "若只想让它不再同步，可改用归档。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                if (deleteTarget) void runAction(deleteTarget.id, async () => {
                  await deleteAsset(deleteTarget.id);
                  return "已删除";
                });
              }}
            >
              {busy ? "删除中…" : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
