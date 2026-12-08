"use client";

import * as React from "react";
import { Loader2Icon, PencilIcon, PlusIcon, StarIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";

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
import { Textarea } from "@/components/ui/textarea";
import { toErrorMessage } from "@/lib/api/client";
import { createTemplate, deleteTemplate, updateTemplate } from "@/lib/api/journal";
import {
  JOURNAL_TEMPLATE_PRESETS,
  MAX_JOURNAL_CONTENT_LENGTH,
  MAX_TEMPLATE_NAME_LENGTH,
  type DailyTemplateDto,
} from "@maple/shared";

type TemplateManagerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: DailyTemplateDto[];
  /** 模板清单变更后整份回传，父级据此刷新「套用模板」下拉 */
  onChange: (next: DailyTemplateDto[]) => void;
};

type Mode = "list" | "form";

/**
 * 每日模板管理（弹层）：新建 / 编辑 / 设默认 / 删除，外加三个内置预设一键复制。
 *
 * 模板是纯文本骨架（Markdown），套用到某天时覆盖当天正文；isDefault 由服务端
 * 保证全局唯一，设新默认时旧的自动取消。
 */
export function TemplateManager({
  open,
  onOpenChange,
  templates,
  onChange,
}: TemplateManagerProps) {
  const id = React.useId();
  const [mode, setMode] = React.useState<Mode>("list");
  const [editing, setEditing] = React.useState<DailyTemplateDto | null>(null);
  const [name, setName] = React.useState("");
  const [contentMd, setContentMd] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<DailyTemplateDto | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [creatingPreset, setCreatingPreset] = React.useState<string | null>(null);

  function backToList() {
    setMode("list");
    setEditing(null);
    setName("");
    setContentMd("");
    setFormError(null);
  }

  function openCreate() {
    setEditing(null);
    setName("");
    setContentMd("");
    setFormError(null);
    setMode("form");
  }

  function openEdit(template: DailyTemplateDto) {
    setEditing(template);
    setName(template.name);
    setContentMd(template.contentMd);
    setFormError(null);
    setMode("form");
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError("模板名称不能为空");
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        const updated = await updateTemplate(editing.id, { name: trimmedName, contentMd });
        onChange(templates.map((item) => (item.id === updated.id ? updated : item)));
        toast.success("模板已更新");
      } else {
        const created = await createTemplate({ name: trimmedName, contentMd });
        onChange([...templates, created]);
        toast.success("模板已创建");
      }
      backToList();
    } catch (error) {
      setFormError(toErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateFromPreset(preset: { name: string; contentMd: string }) {
    if (creatingPreset) return;
    setCreatingPreset(preset.name);
    try {
      const created = await createTemplate({ name: preset.name, contentMd: preset.contentMd });
      onChange([...templates, created]);
      toast.success(`已添加预设「${preset.name}」`);
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setCreatingPreset(null);
    }
  }

  async function handleToggleDefault(template: DailyTemplateDto) {
    try {
      const updated = await updateTemplate(template.id, { isDefault: !template.isDefault });
      // 服务端保证默认唯一：新的默认生效时，其余模板的 isDefault 已被清掉
      onChange(
        templates.map((item) =>
          item.id === updated.id
            ? updated
            : updated.isDefault
              ? { ...item, isDefault: false }
              : item,
        ),
      );
      toast.success(updated.isDefault ? `「${updated.name}」已设为默认` : "已取消默认");
    } catch (error) {
      toast.error(toErrorMessage(error));
    }
  }

  async function handleDelete(template: DailyTemplateDto) {
    if (deleting) return;
    setDeleting(true);
    const snapshot = templates;
    onChange(snapshot.filter((item) => item.id !== template.id));

    try {
      await deleteTemplate(template.id);
      toast.success(`已删除模板「${template.name}」`);
    } catch (error) {
      toast.error(toErrorMessage(error));
      onChange(snapshot);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) backToList();
          onOpenChange(next);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>每日模板</DialogTitle>
            <DialogDescription>
              模板是一段 Markdown 骨架，套用到某天时会覆盖当天正文。默认模板会在新建当天记录时预填。
            </DialogDescription>
          </DialogHeader>

          {mode === "form" ? (
            <form onSubmit={handleSave} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-name`}>名称</Label>
                <Input
                  id={`${id}-name`}
                  value={name}
                  maxLength={MAX_TEMPLATE_NAME_LENGTH}
                  placeholder="例如：日计划与复盘"
                  onChange={(event) => setName(event.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`${id}-content`}>正文骨架</Label>
                <Textarea
                  id={`${id}-content`}
                  value={contentMd}
                  rows={10}
                  maxLength={MAX_JOURNAL_CONTENT_LENGTH}
                  placeholder={"## 今日计划\n\n- \n\n## 进展\n"}
                  className="min-h-40 font-mono text-sm leading-relaxed"
                  onChange={(event) => setContentMd(event.target.value)}
                />
              </div>

              {formError && (
                <p role="alert" className="text-xs text-destructive">
                  {formError}
                </p>
              )}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={saving}
                  onClick={backToList}
                >
                  取消
                </Button>
                <Button type="submit" size="sm" className="rounded-full" disabled={saving}>
                  {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                  {saving ? "保存中…" : editing ? "保存修改" : "创建模板"}
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <>
              {templates.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  还没有模板。可以用下面的内置预设一键添加，或新建空白模板。
                </p>
              ) : (
                <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {templates.map((template) => (
                    <li
                      key={template.id}
                      className="rounded-[var(--radius-lg)] border border-border/70 bg-card/40 p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{template.name}</span>
                            {template.isDefault && (
                              <Badge variant="secondary">
                                <StarIcon aria-hidden />
                                默认
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed whitespace-pre-line text-muted-foreground">
                            {template.contentMd.trim() || "（空模板）"}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => void handleToggleDefault(template)}
                            title={template.isDefault ? "取消默认" : "设为默认"}
                          >
                            <StarIcon aria-hidden />
                            <span className="sr-only">
                              {template.isDefault ? "取消默认" : "设为默认"}：{template.name}
                            </span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => openEdit(template)}
                            title="编辑"
                          >
                            <PencilIcon aria-hidden />
                            <span className="sr-only">编辑 {template.name}</span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive hover:text-destructive"
                            onClick={() => setDeleteTarget(template)}
                            title="删除"
                          >
                            <Trash2Icon aria-hidden />
                            <span className="sr-only">删除 {template.name}</span>
                          </Button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">从内置预设开始</p>
                <div className="flex flex-wrap gap-2">
                  {JOURNAL_TEMPLATE_PRESETS.map((preset) => (
                    <Button
                      key={preset.name}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      disabled={creatingPreset !== null}
                      onClick={() => void handleCreateFromPreset(preset)}
                    >
                      {creatingPreset === preset.name ? (
                        <Loader2Icon className="animate-spin" aria-hidden />
                      ) : (
                        <PlusIcon aria-hidden />
                      )}
                      {preset.name}
                    </Button>
                  ))}
                </div>
              </div>

              <DialogFooter>
                <Button type="button" size="sm" className="rounded-full" onClick={openCreate}>
                  <PlusIcon aria-hidden />
                  新建空白模板
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 删除确认：受控弹窗，确认后立即收起，结果由 toast 承载 */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2Icon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>删除模板「{deleteTarget?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              只删除模板本身。已经套用过它的每日记录不受影响，正文保持原样。此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={() => {
                if (deleteTarget) void handleDelete(deleteTarget);
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
