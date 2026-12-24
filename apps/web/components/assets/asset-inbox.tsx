"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  CheckCheckIcon,
  CheckIcon,
  ChevronDownIcon,
  InboxIcon,
  Loader2Icon,
  TerminalIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { EmptyState } from "@/components/post/empty-state";
import { Button } from "@/components/ui/button";
import { CategoryBadge } from "./asset-meta";
import { batchConfirm, confirmAsset, discardAsset, getInbox } from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AssetDto, Paginated } from "@maple/shared";

type AssetInboxProps = {
  initialData: Paginated<AssetDto>;
};

type InboxCardProps = {
  asset: AssetDto;
  selected: boolean;
  busy: boolean;
  onToggle: (id: string, next: boolean) => void;
  onConfirm: (asset: AssetDto) => void;
  onDiscard: (asset: AssetDto) => void;
};

/**
 * 收件箱单卡：多选框 + 标题 + 类别 + 来源 + 时间，
 * 「原始素材 vs 提炼结果」默认折叠，点开后左右（窄屏上下）对照，方便判断 agent 提炼是否到位。
 */
function InboxCard({ asset, selected, busy, onToggle, onConfirm, onDiscard }: InboxCardProps) {
  const [showDiff, setShowDiff] = React.useState(false);
  const hasRaw = Boolean(asset.rawInput && asset.rawInput.trim());

  return (
    <li
      className={cn(
        "rounded-[var(--radius-lg)] border bg-card/40 p-4 transition-colors",
        selected ? "border-primary/50 bg-primary/4" : "border-border/70 hover:border-border",
      )}
    >
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          disabled={busy}
          onChange={(event) => onToggle(asset.id, event.target.checked)}
          aria-label={`选择「${asset.title || "未命名记忆"}」`}
          className="mt-1 size-4 shrink-0 cursor-pointer rounded border-border accent-[var(--primary)] disabled:cursor-not-allowed"
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 flex-1 text-sm font-medium leading-snug text-balance">
              {asset.title || <span className="text-muted-foreground">未命名记忆</span>}
            </h3>
            <CategoryBadge category={asset.category} />
          </div>

          {/* 提炼结果（始终展示，作为主要内容） */}
          <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-foreground/85 text-pretty">
            {asset.content}
          </p>

          {hasRaw ? (
            <button
              type="button"
              onClick={() => setShowDiff((prev) => !prev)}
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline"
              aria-expanded={showDiff}
            >
              {showDiff ? "收起原始素材对照" : "对照原始素材"}
              <ChevronDownIcon
                className={cn("size-3 transition-transform", showDiff && "rotate-180")}
                aria-hidden
              />
            </button>
          ) : null}

          {showDiff && hasRaw ? (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <div className="rounded-[var(--radius-md)] border border-border/60 bg-muted/40 p-2.5">
                <p className="mb-1 text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
                  原始素材
                </p>
                <p className="max-h-40 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                  {asset.rawInput}
                </p>
              </div>
              <div className="rounded-[var(--radius-md)] border border-emerald-500/25 bg-emerald-500/6 p-2.5">
                <p className="mb-1 text-[0.65rem] font-medium tracking-wide text-emerald-600 uppercase dark:text-emerald-400">
                  提炼结果
                </p>
                <p className="max-h-40 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-foreground/85">
                  {asset.content}
                </p>
              </div>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.7rem] text-muted-foreground">
            {asset.sourceHarness ? (
              <span className="inline-flex items-center gap-1">
                <TerminalIcon className="size-3" aria-hidden />
                {asset.sourceHarness}
              </span>
            ) : null}
            <span title={asset.createdAt}>捕获于 {formatRelative(asset.createdAt)}</span>
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-border/50 pt-3">
        <Button
          type="button"
          size="sm"
          variant="default"
          className="rounded-full"
          disabled={busy}
          onClick={() => onConfirm(asset)}
        >
          {busy ? <Loader2Icon className="animate-spin" aria-hidden /> : <CheckIcon aria-hidden />}
          确认
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="rounded-full"
          disabled={busy}
          onClick={() => onDiscard(asset)}
        >
          <XIcon aria-hidden />
          丢弃
        </Button>
      </div>
    </li>
  );
}

/**
 * 收件箱：待确认资产的分页列表。
 *
 * - 顶部全选 + 批量确认（POST /assets/batch-confirm）；
 * - 每条可单独确认（绿）/ 丢弃（灰）；
 * - 写操作成功后本地移除该条并 router.refresh() 刷新统计；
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

  function removeItems(ids: string[]) {
    const set = new Set(ids);
    setData((prev) => ({ ...prev, items: prev.items.filter((item) => !set.has(item.id)) }));
    setSelected((prev) => {
      const copy = new Set(prev);
      ids.forEach((id) => copy.delete(id));
      return copy;
    });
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
      {/* 批量操作栏 */}
      {items.length > 0 ? (
        <div className="glass-panel flex flex-wrap items-center gap-3 p-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              disabled={batching}
              aria-label="全选本页"
              className="size-4 cursor-pointer rounded border-border accent-[var(--primary)]"
            />
            全选本页
          </label>
          <span className="text-xs text-muted-foreground tabular-nums">
            已选 {selected.size} 条
          </span>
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
              <InboxCard
                key={asset.id}
                asset={asset}
                selected={selected.has(asset.id)}
                busy={busyId === asset.id}
                onToggle={toggle}
                onConfirm={handleConfirm}
                onDiscard={handleDiscard}
              />
            ))}
          </ul>
        )}
      </div>

      {/* 分页 */}
      {data.total > pageSize ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground tabular-nums">
            共 {data.total} 条 · 第 {data.page} / {totalPages} 页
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
    </div>
  );
}
