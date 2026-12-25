"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  CheckCheckIcon,
  InboxIcon,
  Loader2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { EmptyState } from "@/components/post/empty-state";
import { Button } from "@/components/ui/button";
import { AssetEditor, type AssetEditorMode } from "./asset-editor";
import { MemoryCard } from "./memory-card";
import { batchConfirm, confirmAsset, discardAsset, getInbox } from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import type { AssetDto, Paginated } from "@maple/shared";

type AssetInboxProps = {
  initialData: Paginated<AssetDto>;
};

/**
 * 收件箱：待确认资产的分页列表。
 *
 * - 顶部凹槽分段控件（全选本页 / 清除选择）+ 待确认计数 + 批量确认（POST /assets/batch-confirm）；
 * - 每条复用 MemoryCard：标题 / 「查看全文」打开查看弹窗（原始素材 vs 提炼结果对照、元信息、确认 / 丢弃 / 编辑），
 *   卡片上保留确认 / 丢弃快操作；
 * - 写操作成功后本地移除该条并 router.refresh() 刷新统计，对应弹窗一并关闭；
 * - 空态引导等待 agent 捕获。
 */
export function AssetInbox({ initialData }: AssetInboxProps) {
  const router = useRouter();
  const [data, setData] = React.useState<Paginated<AssetDto>>(initialData);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [batching, setBatching] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [dialog, setDialog] = React.useState<{ asset: AssetDto; mode: AssetEditorMode } | null>(
    null,
  );

  const items = data.items;
  const pageSize = data.pageSize || 20;
  const totalPages = Math.max(1, data.totalPages);

  // 翻页时重新拉取
  const isFirstRender = React.useRef(true);
  React.useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    let cancelled = false;
    setLoading(true);
    getInbox({ page, pageSize })
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setSelected(new Set());
        }
      })
      .catch((err) => {
        if (!cancelled) toast.error(toErrorMessage(err, "加载失败，请稍后重试"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, pageSize]);

  const allSelected = items.length > 0 && items.every((item) => selected.has(item.id));

  function toggle(id: string, next: boolean) {
    setSelected((prev) => {
      const copy = new Set(prev);
      if (next) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  }

  function toggleAll() {
    setSelected((prev) => {
      if (items.every((item) => prev.has(item.id))) return new Set();
      return new Set(items.map((item) => item.id));
    });
  }

  function clearSelection() {
    setSelected(new Set());
  }

  function patchItem(updated: AssetDto) {
    setData((prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
    }));
  }

  function removeItems(ids: string[]) {
    const set = new Set(ids);
    setData((prev) => ({ ...prev, items: prev.items.filter((item) => !set.has(item.id)) }));
    setSelected((prev) => {
      const copy = new Set(prev);
      ids.forEach((id) => copy.delete(id));
      return copy;
    });
    setDialog((prev) => (prev && set.has(prev.asset.id) ? null : prev));
  }

  async function handleConfirm(asset: AssetDto) {
    setBusyId(asset.id);
    try {
      await confirmAsset(asset.id);
      removeItems([asset.id]);
      toast.success("已确认，记忆已生效");
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "确认失败，请稍后重试"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDiscard(asset: AssetDto) {
    setBusyId(asset.id);
    try {
      await discardAsset(asset.id);
      removeItems([asset.id]);
      toast.success("已丢弃");
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "丢弃失败，请稍后重试"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleBatchConfirm() {
    const ids = Array.from(selected);
    if (ids.length === 0 || batching) return;
    setBatching(true);
    try {
      const result = await batchConfirm(ids);
      removeItems(ids);
      toast.success(`已批量确认 ${result.confirmed} 条记忆`);
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "批量确认失败，请稍后重试"));
    } finally {
      setBatching(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* 批量操作栏：凹槽分段控件贴内容，右侧待确认计数 + 批量确认 */}
      {items.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="glass-bar-inline flex items-center gap-1 p-1">
            <button
              type="button"
              onClick={toggleAll}
              disabled={batching}
              aria-pressed={allSelected}
              data-active={allSelected}
              className="bar-pill cursor-pointer px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            >
              <CheckCheckIcon className="size-3.5" aria-hidden />
              {allSelected ? "取消全选" : "全选本页"}
            </button>
            {selected.size > 0 ? (
              <button
                type="button"
                onClick={clearSelection}
                disabled={batching}
                className="bar-pill cursor-pointer px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
              >
                <XIcon className="size-3.5" aria-hidden />
                清除选择
              </button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            共 {data.total} 条待确认
            {selected.size > 0 ? ` · 已选 ${selected.size}` : ""}
          </p>
          <div className="ml-auto">
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              disabled={selected.size === 0 || batching}
              onClick={handleBatchConfirm}
            >
              {batching ? (
                <Loader2Icon className="animate-spin" aria-hidden />
              ) : (
                <CheckCheckIcon aria-hidden />
              )}
              {batching ? "确认中…" : `批量确认${selected.size ? ` (${selected.size})` : ""}`}
            </Button>
          </div>
        </div>
      ) : null}

      {/* 列表 */}
      <div className="relative">
        {loading ? (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[var(--radius-lg)] bg-background/50 backdrop-blur-[1px]">
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              加载中…
            </span>
          </div>
        ) : null}

        {items.length === 0 ? (
          <EmptyState
            icon={<InboxIcon className="size-5" />}
            title="收件箱为空"
            description="等待 agent 在你的编码会话中捕获新记忆，它们会先出现在这里等你确认。"
          />
        ) : (
          <ul className="space-y-3">
            {items.map((asset) => (
              <MemoryCard
                key={asset.id}
                asset={asset}
                busy={busyId === asset.id}
                selectable
                selected={selected.has(asset.id)}
                onToggleSelect={toggle}
                onOpen={(a) => setDialog({ asset: a, mode: "view" })}
                onEdit={(a) => setDialog({ asset: a, mode: "edit" })}
                onConfirm={handleConfirm}
                onDiscard={handleDiscard}
                showStatus={false}
              />
            ))}
          </ul>
        )}
      </div>

      {/* 分页 */}
      {data.total > pageSize ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground tabular-nums">
            第 {data.page} / {totalPages} 页
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={page <= 1 || loading}
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
            >
              上一页
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
            >
              下一页
            </Button>
          </div>
        </div>
      ) : null}

      {/* 查看 / 编辑弹窗：从卡片标题 / 「查看全文」进查看态，铅笔直接进编辑态 */}
      <AssetEditor
        asset={dialog?.asset ?? null}
        initialMode={dialog?.mode ?? "view"}
        busy={dialog ? busyId === dialog.asset.id : false}
        onConfirm={handleConfirm}
        onDiscard={handleDiscard}
        onClose={() => setDialog(null)}
        onSaved={(saved) => {
          patchItem(saved);
          router.refresh();
        }}
      />
    </div>
  );
}
