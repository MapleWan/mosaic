"use client";

import * as React from "react";
import { HistoryIcon, Loader2Icon, RotateCcwIcon, ScaleIcon } from "lucide-react";
import { toast } from "sonner";

import { SourceForm } from "./source-form";
import { VersionDiff } from "./version-diff";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { getRevision, listRevisions, rollbackAsset, updateAsset } from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  AssetDto,
  AssetRevisionDetailDto,
  AssetRevisionDto,
  AssetScope,
  Paginated,
} from "@maple/shared";

/**
 * Skill 编辑器右栏：元信息 / 来源追踪 / 版本时间线三段纵向滚动。
 *
 * - 元信息与来源保存后把服务端最新资产交回父级（onAssetSaved）；
 * - 回滚改变内容，走 onContentMutated 通知父级整树 reload；
 * - 时间线随资产更新（asset.updatedAt / currentVersion 变化）自动刷新，
 *   首屏只有最近 5 条，「查看全部」一次拉满（历史总量 ≤ MAX_REVISION_HISTORY）。
 */

const TIMELINE_PAGE_SIZE = 5;
const FULL_PAGE_SIZE = 100;

type MetadataPanelProps = {
  asset: AssetDto;
  /** RSC 注入的版本历史第一页 */
  initialRevisions: Paginated<AssetRevisionDto>;
  /** 当前是否有未保存修改（用于回滚确认的警告文案） */
  isDirty: boolean;
  /** 元信息 / 来源保存成功（内容不变的轻更新） */
  onAssetSaved: (asset: AssetDto) => void;
  /** 回滚成功后通知父级以服务端事实整树 reload */
  onContentMutated: () => void;
};

export function MetadataPanel({
  asset,
  initialRevisions,
  isDirty,
  onAssetSaved,
  onContentMutated,
}: MetadataPanelProps) {
  const headingId = React.useId();

  /* ------------------------------ 基本信息表单 ------------------------------ */

  const [title, setTitle] = React.useState(asset.title);
  const [tags, setTags] = React.useState(asset.tags);
  const [scope, setScope] = React.useState<AssetScope>(asset.scope);
  const [savingMeta, setSavingMeta] = React.useState(false);

  // asset 对象被父级整体替换（保存 / 回滚后 reload）时，表单与服务端对齐
  React.useEffect(() => {
    setTitle(asset.title);
    setTags(asset.tags);
    setScope(asset.scope);
  }, [asset]);

  const titleTrimmed = title.trim();
  const metaDirty =
    (titleTrimmed.length > 0 && titleTrimmed !== asset.title) ||
    tags !== asset.tags ||
    scope !== asset.scope;

  async function handleSaveMeta() {
    if (!metaDirty || savingMeta) return;
    setSavingMeta(true);
    try {
      const updated = await updateAsset(asset.id, {
        title: titleTrimmed,
        tags,
        scope,
      });
      onAssetSaved(updated);
      toast.success("技能信息已保存");
    } catch (err) {
      toast.error(toErrorMessage(err, "保存失败，请稍后重试"));
    } finally {
      setSavingMeta(false);
    }
  }

  /* ------------------------------ 版本时间线 ------------------------------ */

  const [revisions, setRevisions] = React.useState<AssetRevisionDto[]>(initialRevisions.items);
  const [total, setTotal] = React.useState(initialRevisions.total);
  const [page, setPage] = React.useState(initialRevisions.page);
  const [totalPages, setTotalPages] = React.useState(initialRevisions.totalPages);
  const [expanded, setExpanded] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);

  const refreshTimeline = React.useCallback(async () => {
    try {
      const res = await listRevisions(asset.id, {
        page: 1,
        pageSize: expanded ? FULL_PAGE_SIZE : TIMELINE_PAGE_SIZE,
      });
      setRevisions(res.items);
      setTotal(res.total);
      setPage(res.page);
      setTotalPages(res.totalPages);
    } catch {
      // 时间线刷新失败不打断主流程：面板仍显示上一次的数据，
      // 下一次资产更新（保存 / 回滚）会再次触发刷新
    }
  }, [asset.id, expanded]);

  // 资产更新（保存主内容 / 回滚都会推进 currentVersion）后自动刷新时间线
  const seenRef = React.useRef(`${asset.updatedAt}:${asset.currentVersion}`);
  React.useEffect(() => {
    const key = `${asset.updatedAt}:${asset.currentVersion}`;
    if (key === seenRef.current) return;
    seenRef.current = key;
    void refreshTimeline();
  }, [asset.updatedAt, asset.currentVersion, refreshTimeline]);

  async function handleViewAll() {
    setLoadingMore(true);
    try {
      const res = await listRevisions(asset.id, { page: 1, pageSize: FULL_PAGE_SIZE });
      setRevisions(res.items);
      setTotal(res.total);
      setPage(res.page);
      setTotalPages(res.totalPages);
      setExpanded(true);
    } catch (err) {
      toast.error(toErrorMessage(err, "版本历史加载失败"));
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleLoadMore() {
    const next = page + 1;
    setLoadingMore(true);
    try {
      const res = await listRevisions(asset.id, { page: next, pageSize: FULL_PAGE_SIZE });
      setRevisions((prev) => [...prev, ...res.items]);
      setTotal(res.total);
      setPage(res.page);
      setTotalPages(res.totalPages);
    } catch (err) {
      toast.error(toErrorMessage(err, "版本历史加载失败"));
    } finally {
      setLoadingMore(false);
    }
  }

  /* ------------------------------- diff 查看 ------------------------------- */

  const [diffTarget, setDiffTarget] = React.useState<{
    rev: AssetRevisionDto;
    detail: AssetRevisionDetailDto;
  } | null>(null);
  const [diffLoadingId, setDiffLoadingId] = React.useState<string | null>(null);

  async function openDiff(rev: AssetRevisionDto) {
    setDiffLoadingId(rev.id);
    try {
      const detail = await getRevision(asset.id, rev.version);
      setDiffTarget({ rev, detail });
    } catch (err) {
      toast.error(toErrorMessage(err, "版本详情加载失败"));
    } finally {
      setDiffLoadingId(null);
    }
  }

  /* -------------------------------- 回滚 -------------------------------- */

  const [rollbackTarget, setRollbackTarget] = React.useState<AssetRevisionDto | null>(null);
  const [rollingBack, setRollingBack] = React.useState(false);

  async function handleRollback() {
    if (!rollbackTarget || rollingBack) return;
    setRollingBack(true);
    try {
      await rollbackAsset(asset.id, rollbackTarget.version);
      toast.success(`已回滚到 v${rollbackTarget.version}`);
      setRollbackTarget(null);
      onContentMutated();
    } catch (err) {
      toast.error(toErrorMessage(err, "回滚失败，请稍后重试"));
    } finally {
      setRollingBack(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      {/* 基本信息 */}
      <section aria-labelledby={`${headingId}-meta`} className="space-y-3 p-4">
        <h2
          id={`${headingId}-meta`}
          className="text-xs font-medium tracking-wide text-muted-foreground"
        >
          基本信息
        </h2>
        <div className="space-y-1.5">
          <Label htmlFor={`${headingId}-title`} className="text-xs">
            标题
          </Label>
          <Input
            id={`${headingId}-title`}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={200}
            placeholder="技能标题"
            className="text-xs"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${headingId}-tags`} className="text-xs">
            标签（逗号分隔）
          </Label>
          <Input
            id={`${headingId}-tags`}
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            maxLength={500}
            placeholder="如 cli, workflow"
            className="text-xs"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${headingId}-scope`} className="text-xs">
            作用域
          </Label>
          <Select
            value={scope}
            onValueChange={(value) => setScope(value as AssetScope)}
            disabled={savingMeta}
          >
            <SelectTrigger id={`${headingId}-scope`} className="w-full text-xs" aria-label="作用域">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="user">用户级</SelectItem>
              <SelectItem value="project">项目级</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          size="sm"
          className="w-full rounded-full"
          disabled={!metaDirty || savingMeta}
          onClick={() => void handleSaveMeta()}
        >
          {savingMeta ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
          {savingMeta ? "保存中…" : "保存信息"}
        </Button>
      </section>

      <Separator />

      {/* 来源信息 */}
      <section aria-labelledby={`${headingId}-source`} className="space-y-3 p-4">
        <h2
          id={`${headingId}-source`}
          className="text-xs font-medium tracking-wide text-muted-foreground"
        >
          来源信息
        </h2>
        <SourceForm asset={asset} onSaved={onAssetSaved} />
      </section>

      <Separator />

      {/* 版本历史 */}
      <section aria-labelledby={`${headingId}-history`} className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2
            id={`${headingId}-history`}
            className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground"
          >
            <HistoryIcon className="size-3.5" aria-hidden />
            版本历史
            {total > 0 ? <span className="font-normal">（{total}）</span> : null}
          </h2>
        </div>

        {revisions.length === 0 ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            还没有版本记录。保存内容变更后会在这里记录时间线。
          </p>
        ) : (
          <>
            <ol className="space-y-1">
              {revisions.map((rev) => {
                const isCurrent = rev.version === asset.currentVersion;
                return (
                  <li
                    key={rev.id}
                    className="group rounded-[var(--radius-md)] px-2 py-2 transition-colors hover:bg-muted/40"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "font-mono text-xs font-semibold tabular-nums",
                          isCurrent ? "text-primary" : "text-foreground/80",
                        )}
                      >
                        v{rev.version}
                      </span>
                      {isCurrent ? (
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[0.6rem] font-medium text-primary">
                          当前
                        </span>
                      ) : null}
                      <span className="ml-auto shrink-0 text-[0.65rem] text-muted-foreground">
                        {formatRelative(rev.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 break-words text-xs leading-relaxed text-foreground/85">
                      {rev.changeNote || rev.title || "（无变更说明）"}
                    </p>
                    <p className="mt-0.5 truncate text-[0.65rem] text-muted-foreground" title={rev.changedBy}>
                      由 {rev.changedBy} 变更
                    </p>
                    <div
                      className={cn(
                        "mt-1.5 flex items-center gap-1.5 transition-opacity",
                        isCurrent
                          ? "hidden"
                          : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
                      )}
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 rounded-full px-2 text-[0.7rem]"
                        disabled={diffLoadingId === rev.id}
                        onClick={() => void openDiff(rev)}
                      >
                        {diffLoadingId === rev.id ? (
                          <Loader2Icon className="size-3 animate-spin" aria-hidden />
                        ) : (
                          <ScaleIcon className="size-3" aria-hidden />
                        )}
                        对比当前
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 rounded-full px-2 text-[0.7rem]"
                        onClick={() => setRollbackTarget(rev)}
                      >
                        <RotateCcwIcon className="size-3" aria-hidden />
                        回滚到此版本
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>

            {!expanded && total > TIMELINE_PAGE_SIZE ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full rounded-full text-xs"
                disabled={loadingMore}
                onClick={() => void handleViewAll()}
              >
                {loadingMore ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                查看全部 {total} 条
              </Button>
            ) : null}
            {expanded && totalPages > page ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full rounded-full text-xs"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
              >
                {loadingMore ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                加载更多（第 {page + 1}/{totalPages} 页）
              </Button>
            ) : null}
          </>
        )}
      </section>

      {/* 回滚确认 */}
      <AlertDialog
        open={rollbackTarget !== null}
        onOpenChange={(open) => {
          if (!open && !rollingBack) setRollbackTarget(null);
        }}
      >
        <AlertDialogContent className="data-[size=default]:sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogMedia>
              <RotateCcwIcon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>回滚到 v{rollbackTarget?.version}？</AlertDialogTitle>
            <AlertDialogDescription>
              将以该版本的正文与附属文件生成一个新版本，当前历史不会丢失。
              {isDirty
                ? "注意：页面上有未保存的修改，回滚完成后会以服务端内容覆盖本地编辑。"
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rollingBack}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={rollingBack}
              onClick={(event) => {
                event.preventDefault();
                void handleRollback();
              }}
            >
              {rollingBack ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
              {rollingBack ? "回滚中…" : "确认回滚"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* diff 查看 */}
      <Dialog
        open={diffTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDiffTarget(null);
        }}
      >
        <DialogContent className="data-[size=default]:sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>v{diffTarget?.rev.version} 与当前版本对比</DialogTitle>
            <DialogDescription>
              左列为该版本行号、右列为当前行号；绿色为新增行，红色为删除行。
            </DialogDescription>
          </DialogHeader>
          {diffTarget ? (
            <div className="max-h-[70vh] overflow-y-auto">
              <VersionDiff
                revision={diffTarget.detail}
                currentContent={asset.content ?? ""}
                currentFiles={asset.files ?? []}
              />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
