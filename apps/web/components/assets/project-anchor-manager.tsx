"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AnchorIcon,
  CheckIcon,
  GitMergeIcon,
  Loader2Icon,
  PencilIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { mergeAnchors, renameAnchor } from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import { formatDate } from "@/lib/format";
import type { ProjectAnchorDto } from "@maple/shared";

type ProjectAnchorManagerProps = {
  initialAnchors: ProjectAnchorDto[];
};

/** fingerprint 太长，列表里截短展示，完整值放 title 悬停可见 */
function shortFingerprint(fingerprint: string): string {
  if (fingerprint.length <= 16) return fingerprint;
  return `${fingerprint.slice(0, 10)}…${fingerprint.slice(-4)}`;
}

/**
 * 项目锚点管理：改名 + 合并去重。
 *
 * - 列表：显示名、fingerprint（截短）、remote URL、更新时间；
 * - 改名走 inline edit（点铅笔 → 输入框 → 保存 / 取消），PATCH /assets/anchors/:id；
 * - 合并：勾选多个锚点 → 指定保留的目标 → 其余作为源合并进目标，POST /assets/anchors/merge。
 *
 * 锚点由 harness 在捕获项目级记忆时自动创建，这里只做人工整理，不提供删除。
 */
export function ProjectAnchorManager({ initialAnchors }: ProjectAnchorManagerProps) {
  const router = useRouter();
  const id = React.useId();

  const [anchors, setAnchors] = React.useState<ProjectAnchorDto[]>(initialAnchors);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editName, setEditName] = React.useState("");
  const [savingId, setSavingId] = React.useState<string | null>(null);

  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [targetId, setTargetId] = React.useState<string>("");
  const [mergeOpen, setMergeOpen] = React.useState(false);
  const [merging, setMerging] = React.useState(false);

  function startEdit(anchor: ProjectAnchorDto) {
    setEditingId(anchor.id);
    setEditName(anchor.displayName);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditName("");
  }

  async function saveEdit(anchor: ProjectAnchorDto) {
    const trimmed = editName.trim();
    if (!trimmed || savingId === anchor.id) return;
    if (trimmed === anchor.displayName) {
      cancelEdit();
      return;
    }
    setSavingId(anchor.id);
    try {
      const updated = await renameAnchor(anchor.id, { displayName: trimmed });
      setAnchors((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      cancelEdit();
      toast.success("锚点已改名");
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "改名失败，请稍后重试"));
    } finally {
      setSavingId(null);
    }
  }

  function toggleSelect(anchorId: string, next: boolean) {
    setSelected((prev) => {
      const copy = new Set(prev);
      if (next) copy.add(anchorId);
      else copy.delete(anchorId);
      return copy;
    });
  }

  const selectedAnchors = anchors.filter((anchor) => selected.has(anchor.id));
  const canMerge = selectedAnchors.length >= 2;

  function openMerge() {
    if (!canMerge) return;
    // 默认把第一个选中项作为保留目标
    setTargetId(selectedAnchors[0].id);
    setMergeOpen(true);
  }

  async function handleMerge() {
    if (!targetId || merging) return;
    const sourceIds = selectedAnchors.map((anchor) => anchor.id).filter((anchorId) => anchorId !== targetId);
    if (sourceIds.length === 0) return;
    setMerging(true);
    try {
      await mergeAnchors({ targetId, sourceIds });
      setAnchors((prev) => prev.filter((anchor) => !sourceIds.includes(anchor.id)));
      setSelected(new Set());
      setMergeOpen(false);
      toast.success(`已合并 ${sourceIds.length} 个锚点`);
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "合并失败，请稍后重试"));
    } finally {
      setMerging(false);
    }
  }

  const targetAnchor = anchors.find((anchor) => anchor.id === targetId);

  return (
    <div className="space-y-5">
      {/* 合并操作栏 */}
      <div className="glass-panel flex flex-wrap items-center gap-3 p-3">
        <span className="text-sm text-muted-foreground">
          勾选多个重复的项目锚点后合并，被合并锚点下的资产会归入保留的目标。
        </span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">已选 {selected.size} 个</span>
          <Button
            type="button"
            size="sm"
            className="rounded-full"
            disabled={!canMerge}
            onClick={openMerge}
          >
            <GitMergeIcon aria-hidden />
            合并
          </Button>
          {selected.size > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-full"
              onClick={() => setSelected(new Set())}
            >
              清空
            </Button>
          ) : null}
        </div>
      </div>

      {/* 锚点列表 */}
      {anchors.length === 0 ? (
        <EmptyState
          icon={<AnchorIcon className="size-5" />}
          title="还没有项目锚点"
          description="当 agent 在项目里捕获项目级记忆时，会自动创建对应的项目锚点。"
        />
      ) : (
        <ul className="space-y-2">
          {anchors.map((anchor) => {
            const isEditing = editingId === anchor.id;
            const isSelected = selected.has(anchor.id);
            return (
              <li
                key={anchor.id}
                className={`rounded-[var(--radius-lg)] border bg-card/40 p-3 transition-colors ${
                  isSelected ? "border-primary/50 bg-primary/4" : "border-border/70 hover:border-border"
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={(event) => toggleSelect(anchor.id, event.target.checked)}
                    aria-label={`选择锚点「${anchor.displayName}」`}
                    className="mt-1 size-4 shrink-0 cursor-pointer rounded border-border accent-[var(--primary)]"
                  />

                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          value={editName}
                          maxLength={200}
                          autoFocus
                          aria-label="显示名"
                          onChange={(event) => setEditName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              void saveEdit(anchor);
                            }
                            if (event.key === "Escape") cancelEdit();
                          }}
                          className="max-w-xs"
                        />
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          disabled={savingId === anchor.id || !editName.trim()}
                          onClick={() => void saveEdit(anchor)}
                          title="保存"
                        >
                          {savingId === anchor.id ? (
                            <Loader2Icon className="animate-spin" aria-hidden />
                          ) : (
                            <CheckIcon aria-hidden />
                          )}
                          <span className="sr-only">保存</span>
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          onClick={cancelEdit}
                          disabled={savingId === anchor.id}
                          title="取消"
                        >
                          <XIcon aria-hidden />
                          <span className="sr-only">取消</span>
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-words font-medium">{anchor.displayName}</span>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          onClick={() => startEdit(anchor)}
                          title="改名"
                        >
                          <PencilIcon aria-hidden />
                          <span className="sr-only">改名 {anchor.displayName}</span>
                        </Button>
                      </div>
                    )}

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.7rem] text-muted-foreground">
                      <code className="font-mono" title={anchor.fingerprint}>
                        {shortFingerprint(anchor.fingerprint)}
                      </code>
                      {anchor.remoteUrl ? (
                        <span className="truncate font-mono" title={anchor.remoteUrl}>
                          {anchor.remoteUrl}
                        </span>
                      ) : null}
                      <span>更新于 {formatDate(anchor.updatedAt)}</span>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* 合并确认 */}
      <AlertDialog open={mergeOpen} onOpenChange={(open) => !merging && setMergeOpen(open)}>
        <AlertDialogContent className="data-[size=default]:sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogMedia>
              <GitMergeIcon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>合并 {selectedAnchors.length} 个锚点？</AlertDialogTitle>
            <AlertDialogDescription>
              选择要保留的目标锚点，其余锚点下的项目级资产会全部归入目标，被合并的锚点随后删除。此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-1.5">
            <label htmlFor={`${id}-target`} className="text-xs font-medium text-muted-foreground">
              保留的目标锚点
            </label>
            <Select value={targetId} onValueChange={setTargetId} disabled={merging}>
              <SelectTrigger id={`${id}-target`} className="w-full" aria-label="保留的目标锚点">
                <SelectValue placeholder="选择保留哪个" />
              </SelectTrigger>
              <SelectContent>
                {selectedAnchors.map((anchor) => (
                  <SelectItem key={anchor.id} value={anchor.id}>
                    {anchor.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {targetAnchor ? (
              <p className="text-xs text-muted-foreground">
                将合并掉{" "}
                {selectedAnchors
                  .filter((anchor) => anchor.id !== targetId)
                  .map((anchor) => anchor.displayName)
                  .join("、")}
              </p>
            ) : null}
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={merging}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={merging || !targetId}
              onClick={(event) => {
                event.preventDefault();
                void handleMerge();
              }}
            >
              {merging ? "合并中…" : "确认合并"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
