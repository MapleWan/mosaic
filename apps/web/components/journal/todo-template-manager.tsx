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
import { toErrorMessage } from "@/lib/api/client";
import { createTodoTemplate, deleteTodoTemplate, updateTodoTemplate } from "@/lib/api/journal";
import { formatTimeRange, type TemplateItemDraft } from "@/lib/journal-time";
import {
  MAX_TEMPLATE_NAME_LENGTH,
  MAX_TODO_TEMPLATE_ITEMS,
  MAX_TODO_TEXT_LENGTH,
  type DailyTodoTemplateDto,
} from "@maple/shared";

import { TimePicker } from "./time-picker";

type TodoTemplateManagerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: DailyTodoTemplateDto[];
  /** 模板清单变更后整份回传，父级据此刷新「固定待办」下拉 */
  onChange: (next: DailyTodoTemplateDto[]) => void;
};

type Mode = "list" | "form";

/**
 * 每日固定待办模板管理（弹层）：新建 / 编辑 / 设默认 / 删除。
 *
 * 模板是一组待办条目，每条先选时间段（可留空）再写内容；套用到某天时逐条追加到当天末尾，
 * 不覆盖当天已有待办；isDefault 由服务端保证全局唯一，设新默认时旧的自动取消。
 */
export function TodoTemplateManager({
  open,
  onOpenChange,
  templates,
  onChange,
}: TodoTemplateManagerProps) {
  const id = React.useId();
  const [mode, setMode] = React.useState<Mode>("list");
  const [editing, setEditing] = React.useState<DailyTodoTemplateDto | null>(null);
  const [name, setName] = React.useState("");
  const [items, setItems] = React.useState<TemplateItemDraft[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<DailyTodoTemplateDto | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  function backToList() {
    setMode("list");
    setEditing(null);
    setName("");
    setItems([]);
    setFormError(null);
  }

  function openCreate() {
    setEditing(null);
    setName("");
    setItems([{ text: "", startTime: null, endTime: null }]);
    setFormError(null);
    setMode("form");
  }

  function openEdit(template: DailyTodoTemplateDto) {
    setEditing(template);
    setName(template.name);
    setItems(
      template.items.map((item) => ({
        text: item.text,
        startTime: item.startTime ?? null,
        endTime: item.endTime ?? null,
      })),
    );
    setFormError(null);
    setMode("form");
  }

  function updateItem(index: number, patch: Partial<TemplateItemDraft>) {
    setItems((prev) => prev.map((item, position) => (position === index ? { ...item, ...patch } : item)));
  }

  function removeItem(index: number) {
    setItems((prev) => prev.filter((_, position) => position !== index));
  }

  function addItem() {
    setItems((prev) => [...prev, { text: "", startTime: null, endTime: null }]);
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError("模板名称不能为空");
      return;
    }

    // 空行直接忽略；选了时间但没写内容算写错
    const filled = items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item.text.trim() || item.startTime || item.endTime);

    if (filled.length === 0) {
      setFormError("至少写一条固定待办");
      return;
    }
    if (filled.length > MAX_TODO_TEMPLATE_ITEMS) {
      setFormError(`一个模板最多 ${MAX_TODO_TEMPLATE_ITEMS} 条`);
      return;
    }

    const payload: { text: string; startTime: string | null; endTime: string | null }[] = [];
    const seen = new Set<string>();

    for (const { item, index } of filled) {
      const text = item.text.trim();
      if (!text) {
        setFormError(`第 ${index + 1} 条：选了时间就要写要做什么`);
        return;
      }
      if (text.length > MAX_TODO_TEXT_LENGTH) {
        setFormError(`第 ${index + 1} 条最多 ${MAX_TODO_TEXT_LENGTH} 字：「${text.slice(0, 12)}…」`);
        return;
      }
      if (item.startTime && item.endTime && item.endTime < item.startTime) {
        setFormError(`第 ${index + 1} 条：结束时刻不能早于开始时刻`);
        return;
      }

      // 文本与时间段都相同才算重复，同名不同时间是两条不同安排
      const key = `${text}\u0000${item.startTime ?? ""}\u0000${item.endTime ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      payload.push({ text, startTime: item.startTime ?? null, endTime: item.endTime ?? null });
    }

    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        const updated = await updateTodoTemplate(editing.id, { name: trimmedName, items: payload });
        onChange(templates.map((item) => (item.id === updated.id ? updated : item)));
        toast.success("固定待办模板已更新");
      } else {
        const created = await createTodoTemplate({ name: trimmedName, items: payload });
        onChange([...templates, created]);
        toast.success("固定待办模板已创建");
      }
      backToList();
    } catch (error) {
      setFormError(toErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleDefault(template: DailyTodoTemplateDto) {
    try {
      const updated = await updateTodoTemplate(template.id, { isDefault: !template.isDefault });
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

  async function handleDelete(template: DailyTodoTemplateDto) {
    if (deleting) return;
    setDeleting(true);
    const snapshot = templates;
    onChange(snapshot.filter((item) => item.id !== template.id));

    try {
      await deleteTodoTemplate(template.id);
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
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>每日固定待办</DialogTitle>
            <DialogDescription>
              把每天固定要做的事存成模板，每条先选时间段再写内容。套用时逐条追加到当天待办末尾，
              不会覆盖已有待办；当天已经有完全相同的未完成待办会自动跳过。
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
                  placeholder="例如：工作日例行"
                  onChange={(event) => setName(event.target.value)}
                />
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium">固定待办</p>

                <div className="space-y-2">
                  {items.map((item, index) => (
                    <div
                      key={index}
                      className="flex flex-wrap items-center gap-2 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-2 py-2"
                    >
                      <TimePicker
                        value={item.startTime}
                        onChange={(next) =>
                          updateItem(index, {
                            startTime: next,
                            // 开始时刻推到结束时刻之后时，清掉结束时刻
                            ...(next && item.endTime && item.endTime < next ? { endTime: null } : {}),
                          })
                        }
                        placeholder="开始"
                        ariaLabel={`第 ${index + 1} 条的开始时刻`}
                        className="w-24"
                      />
                      <TimePicker
                        value={item.endTime}
                        onChange={(next) => updateItem(index, { endTime: next })}
                        placeholder="结束"
                        min={item.startTime}
                        ariaLabel={`第 ${index + 1} 条的结束时刻`}
                        className="w-24"
                      />
                      <Input
                        value={item.text}
                        maxLength={MAX_TODO_TEXT_LENGTH}
                        placeholder="要做什么"
                        aria-label={`第 ${index + 1} 条的待办内容`}
                        className="min-w-32 flex-1"
                        onChange={(event) => updateItem(index, { text: event.target.value })}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-destructive hover:text-destructive"
                        onClick={() => removeItem(index)}
                        title="删除这条"
                      >
                        <Trash2Icon aria-hidden />
                        <span className="sr-only">删除第 {index + 1} 条</span>
                      </Button>
                    </div>
                  ))}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={items.length >= MAX_TODO_TEMPLATE_ITEMS}
                  onClick={addItem}
                >
                  <PlusIcon aria-hidden />
                  添加一条
                </Button>

                <p className="text-xs text-muted-foreground">
                  每条先选时间段（不选就是不排时间），再写要做什么；空着的行会被忽略，最多{" "}
                  {MAX_TODO_TEMPLATE_ITEMS} 条。
                </p>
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
                  还没有固定待办模板。把每天都要做的事建成一个模板，明天起一键加入当天。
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
                            <Badge variant="outline">{template.items.length} 条</Badge>
                            {template.isDefault && (
                              <Badge variant="secondary">
                                <StarIcon aria-hidden />
                                默认
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {template.items.length > 0
                              ? template.items
                                  .map(
                                    (item) =>
                                      `${formatTimeRange(item.startTime, item.endTime) ?? "未排时间"} ${item.text}`,
                                  )
                                  .join(" · ")
                              : "（空模板）"}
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

              <DialogFooter>
                <Button type="button" size="sm" className="rounded-full" onClick={openCreate}>
                  <PlusIcon aria-hidden />
                  新建固定待办模板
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
              只删除模板本身。已经套用到某天的待办属于当天记录，不受影响。此操作不可撤销。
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
