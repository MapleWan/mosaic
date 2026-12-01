"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircleIcon,
  ExternalLinkIcon,
  FilePlus2Icon,
  LibraryIcon,
  Loader2Icon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Textarea } from "@/components/ui/textarea";
import { SeriesPostPicker } from "@/components/settings/series-post-picker";
import { toErrorMessage } from "@/lib/api/client";
import { createSeries, deleteSeries, updateSeries } from "@/lib/api/series";
import { cn } from "@/lib/utils";
import type { SeriesDto, SpaceDto } from "@maple/shared";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 一个空间 + 它下面的系列（首屏由服务端取好，客户端只做写操作后的本地更新） */
export type SeriesGroup = {
  space: SpaceDto;
  series: SeriesDto[];
};

type SeriesManagerProps = {
  groups: SeriesGroup[];
};

type SeriesFormState = {
  spaceId: string;
  name: string;
  slug: string;
  description: string;
};

type SeriesTarget = {
  space: SpaceDto;
  series: SeriesDto;
};

function emptyForm(spaceId: string): SeriesFormState {
  return { spaceId, name: "", slug: "", description: "" };
}

/** 服务端按 name 升序返回，本地插入后同样排序，避免顺序跳动 */
function sortByName(list: SeriesDto[]): SeriesDto[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

/**
 * 系列管理：创建 / 重命名 / 改 slug / 删除 / 批量加入文章。
 *
 * - 系列归属空间，POST /series 需要 spaceId，因此表单里先选空间；
 * - slug 留空由服务端按名称转写（中文走拼音），冲突返回 409 原样展示；
 * - 每行可打开挑选弹层，用 PATCH /posts/series/assign 一次把多篇文章加入本系列；
 * - 删除只会把系列内文章的 seriesId 置空（外键 SetNull），文章本身不删。
 */
export function SeriesManager({ groups }: SeriesManagerProps) {
  const id = React.useId();
  const nameInputRef = React.useRef<HTMLInputElement>(null);

  const [items, setItems] = React.useState<SeriesGroup[]>(groups);
  const [activeSpaceId, setActiveSpaceId] = React.useState<string>(
    () => groups.find((group) => group.series.length > 0)?.space.id ?? groups[0]?.space.id ?? "",
  );

  // 一个系列都没有时默认展开表单，省一次点击
  const [showCreate, setShowCreate] = React.useState(() =>
    groups.every((group) => group.series.length === 0),
  );
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [createForm, setCreateForm] = React.useState<SeriesFormState>(() =>
    emptyForm(activeSpaceId),
  );

  const [editTarget, setEditTarget] = React.useState<SeriesTarget | null>(null);
  const [editForm, setEditForm] = React.useState<SeriesFormState>(emptyForm(""));
  const [editError, setEditError] = React.useState<string | null>(null);
  const [savingEdit, setSavingEdit] = React.useState(false);

  const [deleteTarget, setDeleteTarget] = React.useState<SeriesTarget | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  // 批量加入文章的挑选弹层
  const [pickerTarget, setPickerTarget] = React.useState<SeriesTarget | null>(null);

  const activeGroup = items.find((group) => group.space.id === activeSpaceId) ?? items[0];
  const spaces = items.map((group) => group.space);

  const createSlugError =
    createForm.slug.trim() && !SLUG_PATTERN.test(createForm.slug.trim())
      ? "slug 仅允许小写字母、数字与连字符"
      : null;
  const editSlugError =
    editForm.slug.trim() && !SLUG_PATTERN.test(editForm.slug.trim())
      ? "slug 仅允许小写字母、数字与连字符"
      : null;

  function replaceSeries(spaceId: string, next: (list: SeriesDto[]) => SeriesDto[]) {
    setItems((prev) =>
      prev.map((group) =>
        group.space.id === spaceId ? { ...group, series: next(group.series) } : group,
      ),
    );
  }

  function openCreate() {
    setShowCreate(true);
    window.setTimeout(() => nameInputRef.current?.focus(), 0);
  }

  function selectSpace(spaceId: string) {
    setActiveSpaceId(spaceId);
    if (showCreate) setCreateForm((prev) => ({ ...prev, spaceId }));
  }

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || createSlugError) return;

    const name = createForm.name.trim();
    if (!name) {
      setCreateError("请填写系列名称");
      return;
    }
    if (!createForm.spaceId) {
      setCreateError("请先选择归属空间");
      return;
    }

    const spaceId = createForm.spaceId;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createSeries({
        spaceId,
        name,
        // slug 留空交给服务端按名称转写（空串会被 Zod 拒掉）
        ...(createForm.slug.trim() ? { slug: createForm.slug.trim() } : {}),
        description: createForm.description.trim(),
      });
      replaceSeries(spaceId, (list) => sortByName([...list, created]));
      setActiveSpaceId(spaceId);
      setCreateForm(emptyForm(spaceId));
      setShowCreate(false);
      toast.success(`系列「${created.name}」已创建`, {
        description: `slug：${created.slug} · 现在可在编辑器里选用`,
      });
    } catch (err) {
      const message = toErrorMessage(err, "创建失败，请稍后重试");
      setCreateError(message);
      toast.error(message);
    } finally {
      setCreating(false);
    }
  }

  function openEdit(target: SeriesTarget) {
    setEditTarget(target);
    setEditError(null);
    setEditForm({
      spaceId: target.space.id,
      name: target.series.name,
      slug: target.series.slug,
      description: target.series.description ?? "",
    });
  }

  async function handleEditSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editTarget || savingEdit || editSlugError) return;

    const name = editForm.name.trim();
    if (!name) {
      setEditError("请填写系列名称");
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      const saved = await updateSeries(editTarget.series.id, {
        name,
        // slug 留空表示不修改（服务端对空 slug 会报 400）
        ...(editForm.slug.trim() ? { slug: editForm.slug.trim() } : {}),
        description: editForm.description.trim(),
      });
      replaceSeries(editTarget.space.id, (list) =>
        sortByName(list.map((item) => (item.id === saved.id ? saved : item))),
      );
      setEditTarget(null);
      toast.success("系列已更新");
    } catch (err) {
      // 409 slug 冲突：保持弹层打开，展示后端可读文案
      setEditError(toErrorMessage(err, "保存失败，请稍后重试"));
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteSeries(deleteTarget.series.id);
      replaceSeries(deleteTarget.space.id, (list) =>
        list.filter((item) => item.id !== deleteTarget.series.id),
      );
      toast.success(`系列「${deleteTarget.series.name}」已删除`, {
        description:
          deleteTarget.series.postCount > 0
            ? `${deleteTarget.series.postCount} 篇文章仍保留，只是不再属于该系列`
            : undefined,
      });
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(toErrorMessage(err, "删除失败，请稍后重试"));
    } finally {
      setDeleting(false);
    }
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<LibraryIcon className="size-5" />}
        title="还没有可放置系列的空间"
        description="系列归属空间，请先创建一个空间，再回来把文章串成系列。"
        action={
          <Button asChild variant="outline" className="rounded-full">
            <Link href="/settings/spaces">去空间管理</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby={`${id}-create-heading`} className="glass-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2
              id={`${id}-create-heading`}
              className="font-serif text-lg font-medium tracking-tight"
            >
              新建系列
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              slug 留空时由名称自动生成；创建后在文章编辑器的「系列」下拉里就能选到，
              也可以用列表行的「批量加入文章」一次归集多篇。
            </p>
          </div>
          <Button
            type="button"
            variant={showCreate ? "ghost" : "outline"}
            size="sm"
            className="rounded-full"
            onClick={() => (showCreate ? setShowCreate(false) : openCreate())}
            aria-expanded={showCreate}
            aria-controls={`${id}-create-form`}
          >
            <PlusIcon aria-hidden />
            {showCreate ? "收起表单" : "创建系列"}
          </Button>
        </div>

        {showCreate && (
          <form
            id={`${id}-create-form`}
            onSubmit={handleCreate}
            className="mt-4 space-y-4 border-t border-border/60 pt-4"
            noValidate
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-create-space`}>归属空间</Label>
                <Select value={createForm.spaceId} onValueChange={selectSpace}>
                  <SelectTrigger id={`${id}-create-space`} className="w-full">
                    <SelectValue placeholder="选择空间" />
                  </SelectTrigger>
                  <SelectContent>
                    {spaces.map((space) => (
                      <SelectItem key={space.id} value={space.id}>
                        {space.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-create-name`}>名称</Label>
                <Input
                  id={`${id}-create-name`}
                  ref={nameInputRef}
                  value={createForm.name}
                  maxLength={100}
                  placeholder="全栈系列"
                  onChange={(event) =>
                    setCreateForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-create-slug`}>slug（可选）</Label>
                <Input
                  id={`${id}-create-slug`}
                  value={createForm.slug}
                  maxLength={120}
                  placeholder="留空自动生成"
                  className="font-mono"
                  onChange={(event) =>
                    setCreateForm((prev) => ({ ...prev, slug: event.target.value }))
                  }
                  aria-invalid={Boolean(createSlugError)}
                  aria-describedby={`${id}-create-slug-hint`}
                />
                <p
                  id={`${id}-create-slug-hint`}
                  className={cn(
                    "text-xs",
                    createSlugError ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {createSlugError ?? "仅小写字母、数字与连字符，中文名称会转写为拼音"}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-create-description`}>描述（可选）</Label>
                <Textarea
                  id={`${id}-create-description`}
                  value={createForm.description}
                  rows={2}
                  maxLength={500}
                  className="min-h-16"
                  placeholder="这个系列讲什么"
                  onChange={(event) =>
                    setCreateForm((prev) => ({ ...prev, description: event.target.value }))
                  }
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button type="submit" size="sm" className="rounded-full" disabled={creating}>
                {creating ? (
                  <Loader2Icon className="animate-spin" aria-hidden />
                ) : (
                  <LibraryIcon aria-hidden />
                )}
                {creating ? "创建中…" : "创建系列"}
              </Button>
            </div>

            {createError && (
              <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
                <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {createError}
              </p>
            )}
          </form>
        )}
      </section>

      <section aria-labelledby={`${id}-list-heading`} className="glass-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id={`${id}-list-heading`} className="font-serif text-lg font-medium tracking-tight">
              全部系列
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              共 {items.reduce((sum, group) => sum + group.series.length, 0)} 个 · 系列内文章按编辑器里的序号排列
            </p>
          </div>
          <div className="w-full sm:w-56">
            <Label htmlFor={`${id}-filter-space`} className="sr-only">
              按空间筛选
            </Label>
            <Select value={activeGroup?.space.id} onValueChange={selectSpace}>
              <SelectTrigger id={`${id}-filter-space`} className="w-full">
                <SelectValue placeholder="选择空间" />
              </SelectTrigger>
              <SelectContent>
                {spaces.map((space) => (
                  <SelectItem key={space.id} value={space.id}>
                    {space.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {!activeGroup || activeGroup.series.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              compact
              icon={<LibraryIcon className="size-4" />}
              title={`「${activeGroup?.space.name ?? "该空间"}」还没有系列`}
              description="把同一主题的文章串成系列后，会出现在这里，也会出现在空间首页的系列列表。"
              action={
                <Button type="button" variant="outline" className="rounded-full" onClick={openCreate}>
                  <PlusIcon aria-hidden />
                  创建第一个系列
                </Button>
              }
            />
          </div>
        ) : (
          <ul className="mt-4 space-y-2">
            {activeGroup.series.map((series) => {
              const isPrivateSpace = activeGroup.space.visibility === "private";
              return (
                <li
                  key={series.id}
                  className="rounded-[var(--radius-lg)] border border-border/70 bg-card/40 p-3"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isPrivateSpace ? (
                          <span className="font-medium">{series.name}</span>
                        ) : (
                          <Link
                            href={`/${activeGroup.space.slug}/series/${series.slug}`}
                            className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
                          >
                            {series.name}
                            <ExternalLinkIcon className="size-3 text-muted-foreground" aria-hidden />
                          </Link>
                        )}
                        {isPrivateSpace && (
                          <Badge variant="destructive">
                            <LockIcon aria-hidden />
                            私有空间
                          </Badge>
                        )}
                        <span className="font-mono text-[0.7rem] text-muted-foreground">
                          /{series.slug}
                        </span>
                      </div>
                      {series.description && (
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                          {series.description}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-3 sm:justify-end">
                      <span className="text-xs text-muted-foreground" title="系列内已发布的可见文章数">
                        {series.postCount} 篇
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => setPickerTarget({ space: activeGroup.space, series })}
                          title="批量加入文章"
                        >
                          <FilePlus2Icon aria-hidden />
                          <span className="sr-only">向 {series.name} 批量加入文章</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => openEdit({ space: activeGroup.space, series })}
                          title="编辑系列"
                        >
                          <PencilIcon aria-hidden />
                          <span className="sr-only">编辑 {series.name}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget({ space: activeGroup.space, series });
                          }}
                          title="删除系列"
                          className="text-destructive hover:text-destructive"
                        >
                          <Trash2Icon aria-hidden />
                          <span className="sr-only">删除 {series.name}</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 编辑弹层 */}
      <Dialog
        open={editTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditTarget(null);
            setEditError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>编辑系列</DialogTitle>
            <DialogDescription>
              修改 slug 会改变系列地址，文章里指向系列的链接随之变化。
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditSave} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-edit-name`}>名称</Label>
                <Input
                  id={`${id}-edit-name`}
                  value={editForm.name}
                  maxLength={100}
                  onChange={(event) =>
                    setEditForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-edit-slug`}>slug</Label>
                <Input
                  id={`${id}-edit-slug`}
                  value={editForm.slug}
                  maxLength={120}
                  className="font-mono"
                  onChange={(event) =>
                    setEditForm((prev) => ({ ...prev, slug: event.target.value }))
                  }
                  aria-invalid={Boolean(editSlugError)}
                  aria-describedby={editSlugError ? `${id}-edit-slug-error` : undefined}
                />
                {editSlugError && (
                  <p id={`${id}-edit-slug-error`} className="text-xs text-destructive">
                    {editSlugError}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${id}-edit-description`}>描述</Label>
              <Textarea
                id={`${id}-edit-description`}
                value={editForm.description}
                rows={3}
                maxLength={500}
                className="min-h-20"
                onChange={(event) =>
                  setEditForm((prev) => ({ ...prev, description: event.target.value }))
                }
              />
            </div>

            <p className="text-xs text-muted-foreground">
              归属空间「{editTarget?.space.name}」不可更改；需要迁移请先在文章编辑器里改系列。
            </p>

            {editError && (
              <p
                role="alert"
                className="flex items-start gap-1.5 rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
              >
                <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {editError}
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => setEditTarget(null)}
                disabled={savingEdit}
              >
                取消
              </Button>
              <Button
                type="submit"
                size="sm"
                className="rounded-full"
                disabled={savingEdit || Boolean(editSlugError)}
              >
                {savingEdit ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                {savingEdit ? "保存中…" : "保存修改"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 删除确认 */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2Icon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>删除「{deleteTarget?.series.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              只删除系列本身。系列内的 {deleteTarget?.series.postCount ?? 0} 篇文章不会被删除，
              只是不再属于任何系列，仍可在原空间正常访问。此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>

          {deleteError && (
            <p
              role="alert"
              className="rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
            >
              {deleteError}
            </p>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void handleDelete();
              }}
            >
              {deleting ? "删除中…" : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 批量加入文章 */}
      {pickerTarget && (
        <SeriesPostPicker
          open
          onOpenChange={(next) => {
            if (!next) setPickerTarget(null);
          }}
          space={pickerTarget.space}
          series={pickerTarget.series}
          onAssigned={(updated) =>
            replaceSeries(pickerTarget.space.id, (list) =>
              list.map((item) => (item.id === updated.id ? updated : item)),
            )
          }
        />
      )}
    </div>
  );
}
