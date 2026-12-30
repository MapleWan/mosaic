"use client";

import { SpaceIconPicker } from "./space-icon-picker";
import { SpaceIcon } from "@/components/space-icon";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ExternalLinkIcon,
  FolderPlusIcon,
  GlobeIcon,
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
import { CSRF_HEADER, api, ensureCsrfToken, toErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import type {
  CreateSpaceInput,
  SpaceDto,
  UpdateSpaceInput,
  Visibility,
} from "@maple/shared";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function mutationHeaders(): Promise<Record<string, string>> {
  const token = await ensureCsrfToken();
  return token ? { [CSRF_HEADER]: token } : {};
}

async function createSpace(input: CreateSpaceInput, archive: File | null): Promise<SpaceDto> {
  if (archive) {
    const form = new FormData();
    form.append("space", JSON.stringify(input));
    form.append("archive", archive);
    return api.post<SpaceDto>("/spaces/from-zip", form, { headers: await mutationHeaders() });
  }
  return api.post<SpaceDto>("/spaces", input, { headers: await mutationHeaders() });
}

async function updateSpace(id: string, input: UpdateSpaceInput): Promise<SpaceDto> {
  return api.patch<SpaceDto>(`/spaces/${encodeURIComponent(id)}`, input, {
    headers: await mutationHeaders(),
  });
}

async function deleteSpace(id: string): Promise<void> {
  return api.delete(`/spaces/${encodeURIComponent(id)}`, {
    headers: await mutationHeaders(),
  });
}

async function reorderSpaces(ids: string[]): Promise<void> {
  await api.put<{ ok: true }>("/spaces/order", { ids }, { headers: await mutationHeaders() });
}

type VisibilitySelectProps = {
  id: string;
  value: Visibility;
  onChange: (value: Visibility) => void;
  disabled?: boolean;
};

function VisibilitySelect({ id, value, onChange, disabled }: VisibilitySelectProps) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next === "private" ? "private" : "public")}
      disabled={disabled}
    >
      <SelectTrigger id={id} className="w-full" aria-label="可见性">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="public">
          <GlobeIcon aria-hidden />
          公开：任何人可见
        </SelectItem>
        <SelectItem value="private">
          <LockIcon aria-hidden />
          私有：仅自己可见
        </SelectItem>
      </SelectContent>
    </Select>
  );
}

type CreateFormState = {
  icon: SpaceDto["icon"];
  name: string;
  slug: string;
  description: string;
  visibility: Visibility;
};

const EMPTY_CREATE: CreateFormState = {
  icon: null,
  name: "",
  slug: "",
  description: "",
  visibility: "public",
};

type EditFormState = CreateFormState;

type SpaceManagerProps = {
  initialSpaces: SpaceDto[];
};

/**
 * 空间管理：创建 / 编辑 / 删除 / 排序。
 *
 * - 排序走 PUT /spaces/order（完整 id 顺序），先乐观更新，失败回滚；
 * - slug 冲突与「空间下有文章」都由后端返回 409 可读文案，这里原样展示；
 * - 文章数使用服务端返回的已发布可见文章数。
 */
export function SpaceManager({ initialSpaces }: SpaceManagerProps) {
  const router = useRouter();
  const id = React.useId();
  const archiveInputRef = React.useRef<HTMLInputElement>(null);
  const nameInputRef = React.useRef<HTMLInputElement>(null);

  const [spaces, setSpaces] = React.useState<SpaceDto[]>(initialSpaces);
  const [showCreate, setShowCreate] = React.useState(initialSpaces.length === 0);
  const [archive, setArchive] = React.useState<File | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [createForm, setCreateForm] = React.useState<CreateFormState>(EMPTY_CREATE);

  const [editTarget, setEditTarget] = React.useState<SpaceDto | null>(null);
  const [editForm, setEditForm] = React.useState<EditFormState>(EMPTY_CREATE);
  const [editError, setEditError] = React.useState<string | null>(null);
  const [savingEdit, setSavingEdit] = React.useState(false);

  const [deleteTarget, setDeleteTarget] = React.useState<SpaceDto | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const [reordering, setReordering] = React.useState(false);

  const createSlugError =
    createForm.slug.trim() && !SLUG_PATTERN.test(createForm.slug.trim())
      ? "slug 仅允许小写字母、数字与连字符"
      : null;
  const editSlugError =
    editForm.slug.trim() && !SLUG_PATTERN.test(editForm.slug.trim())
      ? "slug 仅允许小写字母、数字与连字符"
      : null;

  function openCreate() {
    setShowCreate(true);
    window.setTimeout(() => nameInputRef.current?.focus(), 0);
  }

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || createSlugError) return;

    const name = createForm.name.trim();
    if (!name) {
      setCreateError("请填写空间名称");
      return;
    }

    if (archive && (archive.size > 100 * 1024 * 1024 || !/\.zip$/i.test(archive.name))) {
      setCreateError("请选择不超过 100 MB 的空间 ZIP 文件");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createSpace({
        name,
        ...(createForm.slug.trim() ? { slug: createForm.slug.trim() } : {}),
        icon: createForm.icon,
        description: createForm.description.trim(),
        visibility: createForm.visibility,
      }, archive);
      setArchive(null);
      setSpaces((prev) => [...prev, created]);
      // 顶栏和移动端导航的空间列表由根布局读取，局部状态更新后还需刷新布局。
      router.refresh();
      setCreateForm(EMPTY_CREATE);
      setShowCreate(false);
      toast.success(`空间「${created.name}」已创建`, {
        description: archive ? "文章已导入草稿，站内图片和封面已复制。" : `slug：${created.slug}`,
      });
    } catch (err) {
      const message = toErrorMessage(err, "创建失败，请稍后重试");
      setCreateError(message);
      toast.error(message);
    } finally {
      setCreating(false);
    }
  }

  function openEdit(space: SpaceDto) {
    setEditTarget(space);
    setEditError(null);
    setEditForm({
      name: space.name,
      icon: space.icon ?? null,
      slug: space.slug,
      description: space.description ?? "",
      visibility: space.visibility,
    });
  }

  async function handleEditSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editTarget || savingEdit || editSlugError) return;

    const name = editForm.name.trim();
    if (!name) {
      setEditError("请填写空间名称");
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      const saved = await updateSpace(editTarget.id, {
        name,
        // slug 留空表示不修改（服务端对空 slug 会报 400）
        ...(editForm.slug.trim() ? { slug: editForm.slug.trim() } : {}),
        icon: editForm.icon,
        description: editForm.description.trim(),
        visibility: editForm.visibility,
      });
      setSpaces((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
      router.refresh();
      setEditTarget(null);
      toast.success("空间已更新");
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
      await deleteSpace(deleteTarget.id);
      setSpaces((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      router.refresh();
      toast.success(`空间「${deleteTarget.name}」已删除`);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(toErrorMessage(err, "删除失败，请稍后重试"));
    } finally {
      setDeleting(false);
    }
  }

  async function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (reordering || target < 0 || target >= spaces.length) return;

    const previous = spaces;
    const next = [...spaces];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setSpaces(next);
    setReordering(true);

    try {
      await reorderSpaces(next.map((space) => space.id));
      router.refresh();
    } catch (err) {
      setSpaces(previous);
      toast.error(toErrorMessage(err, "排序失败，已恢复原顺序"));
    } finally {
      setReordering(false);
    }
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
              新建空间
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              slug 留空时由名称自动生成；创建后可随时改名、改可见性或删除。
            </p>
          </div>
          <Button
            type="button"
            variant={showCreate ? "ghost" : "outline"}
            size="sm"
            className="rounded-full"
            disabled={creating}
            onClick={() => {
              setArchive(null);
              if (showCreate) setShowCreate(false);
              else openCreate();
            }}
            aria-expanded={showCreate}
            aria-controls={`${id}-create-form`}
          >
            <PlusIcon aria-hidden />
            {showCreate ? "收起表单" : "创建空间"}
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
                <Label htmlFor={`${id}-create-name`}>名称</Label>
                <Input
                  id={`${id}-create-name`}
                  ref={nameInputRef}
                  value={createForm.name}
                  maxLength={80}
                  placeholder="技术笔记"
                  onChange={(event) =>
                    setCreateForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                />
              </div>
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
                  {createSlugError ?? "仅小写字母、数字与连字符，如 tech-notes"}
                </p>
              </div>
            </div>

            <SpaceIconPicker
              value={createForm.icon ?? null}
              disabled={creating}
              onChange={(icon) => setCreateForm((prev) => ({ ...prev, icon }))}
            />

            <div className="space-y-1.5">
              <Label htmlFor={`${id}-create-description`}>描述（可选）</Label>
              <Textarea
                id={`${id}-create-description`}
                value={createForm.description}
                rows={2}
                maxLength={500}
                className="min-h-16"
                placeholder="这个空间收录什么内容"
                onChange={(event) =>
                  setCreateForm((prev) => ({ ...prev, description: event.target.value }))
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${id}-create-archive`}>从空间 ZIP 导入（可选）</Label>
              <Input
                id={`${id}-create-archive`}
                ref={archiveInputRef}
                type="file"
                accept=".zip,application/zip"
                disabled={creating}
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  setArchive(file);
                  setCreateError(null);
                  if (file) setCreateForm((prev) => ({ ...prev, visibility: "private" }));
                }}
              />
              <p className="text-xs text-muted-foreground">
                选择「导出文章」生成的原始 ZIP（最多 100 MB）。文章会保存为私密草稿，图片和封面会复制到新空间。
              </p>
              {archive && createForm.visibility === "public" && (
                <p role="alert" className="text-xs text-destructive">
                  公开空间的图片可通过链接直接访问，即使文章仍是私密草稿。
                </p>
              )}
              {archive && (
                <button type="button" className="text-xs text-primary underline" disabled={creating}
                  onClick={() => {
                    setArchive(null);
                    setCreateError(null);
                    if (archiveInputRef.current) archiveInputRef.current.value = "";
                  }}>
                  移除 ZIP
                </button>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-create-visibility`}>可见性</Label>
                <VisibilitySelect
                  id={`${id}-create-visibility`}
                  disabled={creating}
                  value={createForm.visibility}
                  onChange={(visibility) => setCreateForm((prev) => ({ ...prev, visibility }))}
                />
              </div>

              <Button type="submit" size="sm" className="rounded-full" disabled={creating}>
                {creating ? <Loader2Icon className="animate-spin" aria-hidden /> : <FolderPlusIcon aria-hidden />}
                {creating ? (archive ? "正在导入…" : "创建中…") : archive ? "创建并导入" : "创建空间"}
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id={`${id}-list-heading`} className="font-serif text-lg font-medium tracking-tight">
              全部空间
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              共 {spaces.length} 个 · 顺序即导航顺序，上移 / 下移立即保存
            </p>
          </div>
          {reordering && (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              正在保存顺序…
            </span>
          )}
        </div>

        {spaces.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon={<FolderPlusIcon className="size-5" />}
              title="还没有空间"
              description="空间是文章的顶层容器，先创建第一个空间，再开始写文章。"
              action={
                <Button type="button" variant="outline" className="rounded-full" onClick={openCreate}>
                  <PlusIcon aria-hidden />
                  创建第一个空间
                </Button>
              }
            />
          </div>
        ) : (
          <ul className="mt-4 space-y-2">
            {spaces.map((space, index) => {
              const isPrivate = space.visibility === "private";
              return (
                <li
                  key={space.id}
                  className="rounded-[var(--radius-lg)] border border-border/70 bg-card/40 p-3"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="flex items-center gap-1 sm:w-24 sm:shrink-0">
                      <span className="w-6 text-center font-mono text-[0.65rem] text-muted-foreground">
                        {index + 1}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => void move(index, -1)}
                        disabled={index === 0 || reordering}
                        title="上移"
                      >
                        <ArrowUpIcon aria-hidden />
                        <span className="sr-only">上移 {space.name}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => void move(index, 1)}
                        disabled={index === spaces.length - 1 || reordering}
                        title="下移"
                      >
                        <ArrowDownIcon aria-hidden />
                        <span className="sr-only">下移 {space.name}</span>
                      </Button>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <SpaceIcon icon={space.icon} />
                        {isPrivate ? (
                          <span className="font-medium">{space.name}</span>
                        ) : (
                          <Link
                            href={`/${space.slug}`}
                            className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
                          >
                            {space.name}
                            <ExternalLinkIcon className="size-3 text-muted-foreground" aria-hidden />
                          </Link>
                        )}
                        <Badge variant={isPrivate ? "destructive" : "outline"}>
                          {isPrivate ? (
                            <>
                              <LockIcon aria-hidden />
                              私有
                            </>
                          ) : (
                            <>
                              <GlobeIcon aria-hidden />
                              公开
                            </>
                          )}
                        </Badge>
                        <span className="font-mono text-[0.7rem] text-muted-foreground">
                          /{space.slug}
                        </span>
                      </div>
                      {space.description && (
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                          {space.description}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-3 sm:justify-end">
                      <span className="text-xs text-muted-foreground" title="已发布的可见文章数">
                        {space.postCount ?? 0} 篇
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => openEdit(space)}
                          title="编辑空间"
                        >
                          <PencilIcon aria-hidden />
                          <span className="sr-only">编辑 {space.name}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(space);
                          }}
                          title="删除空间"
                          className="text-destructive hover:text-destructive"
                        >
                          <Trash2Icon aria-hidden />
                          <span className="sr-only">删除 {space.name}</span>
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
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>编辑空间</DialogTitle>
            <DialogDescription>
              修改 slug 会改变空间地址，已收录的文章链接随之变化。
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditSave} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-edit-name`}>名称</Label>
                <Input
                  id={`${id}-edit-name`}
                  value={editForm.name}
                  maxLength={80}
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

            <SpaceIconPicker
              value={editForm.icon ?? null}
              disabled={savingEdit}
              onChange={(icon) => setEditForm((prev) => ({ ...prev, icon }))}
            />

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

            <div className="space-y-1.5">
              <Label htmlFor={`${id}-edit-visibility`}>可见性</Label>
              <VisibilitySelect
                id={`${id}-edit-visibility`}
                value={editForm.visibility}
                onChange={(visibility) => setEditForm((prev) => ({ ...prev, visibility }))}
                disabled={savingEdit}
              />
            </div>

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
            <AlertDialogTitle>删除「{deleteTarget?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              空间内仍有文章时无法删除，需要先迁移或删除文章。此操作不可撤销。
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
    </div>
  );
}
