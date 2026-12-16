"use client";

import * as React from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toErrorMessage } from "@/lib/api/client";
import { createTodo, deleteTodo, updateTodo } from "@/lib/api/journal";
import { formatTimeRange } from "@/lib/journal-time";
import { cn } from "@/lib/utils";
import { MAX_TODO_TEXT_LENGTH, type TodoItemDto, type UpdateTodoInput } from "@maple/shared";

import { TimePicker } from "./time-picker";

type TodoListProps = {
  day: string;
  todos: TodoItemDto[];
  /** 受控：任何增删改勾选排序后都整份回传，父级据此刷新统计 */
  onChange: (next: TodoItemDto[]) => void;
  className?: string;
};

/**
 * 某一天的待办清单（可交互）。
 *
 * 写操作全部立即落库（POST/PATCH/DELETE /journal/todos），本地只做乐观更新，
 * 失败回滚并 toast；顺序以 sortOrder 为准，移动时整份重排并只提交变化的条目。
 */
export function TodoList({ day, todos, onChange, className }: TodoListProps) {
  const id = React.useId();
  const [draft, setDraft] = React.useState("");
  const [draftStart, setDraftStart] = React.useState("");
  const [draftEnd, setDraftEnd] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState("");
  const [editStart, setEditStart] = React.useState("");
  const [editEnd, setEditEnd] = React.useState("");
  const [deleteTarget, setDeleteTarget] = React.useState<TodoItemDto | null>(null);

  // 异步回调里要读最新列表，避免闭包拿到上一次的快照
  const todosRef = React.useRef(todos);
  React.useEffect(() => {
    todosRef.current = todos;
  }, [todos]);

  function replace(updated: TodoItemDto) {
    onChange(todosRef.current.map((todo) => (todo.id === updated.id ? updated : todo)));
  }

  async function handleAdd(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || adding) return;

    const startTime = draftStart || null;
    const endTime = draftEnd || null;
    if (startTime && endTime && endTime < startTime) {
      toast.error("结束时刻不能早于开始时刻");
      return;
    }

    setAdding(true);
    try {
      const created = await createTodo({ day, text, startTime, endTime });
      onChange([...todosRef.current, created]);
      setDraft("");
      setDraftStart("");
      setDraftEnd("");
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setAdding(false);
    }
  }

  async function handleToggle(todo: TodoItemDto) {
    if (busyId) return;
    setBusyId(todo.id);
    const snapshot = todosRef.current;
    onChange(snapshot.map((item) => (item.id === todo.id ? { ...item, done: !todo.done } : item)));

    try {
      replace(await updateTodo(todo.id, { done: !todo.done }));
    } catch (error) {
      toast.error(toErrorMessage(error));
      onChange(snapshot);
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(todo: TodoItemDto) {
    setEditingId(todo.id);
    setEditDraft(todo.text);
    setEditStart(todo.startTime ?? "");
    setEditEnd(todo.endTime ?? "");
  }

  async function handleEditSave(todo: TodoItemDto) {
    const text = editDraft.trim();
    if (!text) {
      toast.error("待办内容不能为空");
      return;
    }

    const startTime = editStart || null;
    const endTime = editEnd || null;
    if (startTime && endTime && endTime < startTime) {
      toast.error("结束时刻不能早于开始时刻");
      return;
    }

    // 只提交真正变了的字段；时间从有到无要显式传 null 才能清空
    const patch: UpdateTodoInput = {};
    if (text !== todo.text) patch.text = text;
    if (startTime !== (todo.startTime ?? null)) patch.startTime = startTime;
    if (endTime !== (todo.endTime ?? null)) patch.endTime = endTime;
    if (Object.keys(patch).length === 0) {
      setEditingId(null);
      return;
    }

    setBusyId(todo.id);
    try {
      replace(await updateTodo(todo.id, patch));
      setEditingId(null);
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(todo: TodoItemDto) {
    if (busyId) return;
    setBusyId(todo.id);
    const snapshot = todosRef.current;
    onChange(snapshot.filter((item) => item.id !== todo.id));

    try {
      await deleteTodo(todo.id);
    } catch (error) {
      toast.error(toErrorMessage(error));
      onChange(snapshot);
    } finally {
      setBusyId(null);
    }
  }

  /** 上移 / 下移：整份按新位置重排 sortOrder，只对发生变化的条目发 PATCH */
  async function handleMove(index: number, delta: -1 | 1) {
    const target = index + delta;
    const snapshot = todosRef.current;
    if (busyId || target < 0 || target >= snapshot.length) return;

    const reordered = [...snapshot];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);

    const next = reordered.map((todo, position) => ({ ...todo, sortOrder: position }));
    const previousOrder = new Map(snapshot.map((todo) => [todo.id, todo.sortOrder]));
    const changed = next.filter((todo) => previousOrder.get(todo.id) !== todo.sortOrder);

    onChange(next);
    try {
      await Promise.all(changed.map((todo) => updateTodo(todo.id, { sortOrder: todo.sortOrder })));
    } catch (error) {
      toast.error(toErrorMessage(error));
      onChange(snapshot);
    }
  }

  return (
    <div className={cn("space-y-3", className)}>
      <form onSubmit={handleAdd} className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${id}-draft`} className="sr-only">
          新增待办
        </Label>
        <Input
          id={`${id}-draft`}
          value={draft}
          maxLength={MAX_TODO_TEXT_LENGTH}
          placeholder="今天要做的一件事…"
          className="min-w-40 flex-1"
          onChange={(event) => setDraft(event.target.value)}
        />
        <TimePicker
          value={draftStart || null}
          onChange={(next) => {
            setDraftStart(next ?? "");
            // 开始时刻推到结束时刻之后时，清掉结束时刻，避免出现倒挂区间
            if (next && draftEnd && draftEnd < next) setDraftEnd("");
          }}
          placeholder="开始"
          ariaLabel="开始时刻（可不选）"
          className="w-24"
        />
        <TimePicker
          value={draftEnd || null}
          onChange={(next) => setDraftEnd(next ?? "")}
          placeholder="结束"
          min={draftStart || null}
          ariaLabel="结束时刻（可不选）"
          className="w-24"
        />
        <Button type="submit" size="sm" className="shrink-0 rounded-full" disabled={adding || !draft.trim()}>
          {adding ? <Loader2Icon className="animate-spin" aria-hidden /> : <PlusIcon aria-hidden />}
          添加
        </Button>
      </form>

      {todos.length === 0 ? (
        <p className="text-sm text-muted-foreground">今天还没有待办，写一条试试。</p>
      ) : (
        <ul className="space-y-1.5">
          {todos.map((todo, index) => (
            <li
              key={todo.id}
              className="flex items-start gap-2 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-3 py-2"
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={todo.done}
                aria-label={`${todo.done ? "取消完成" : "标记完成"}：${todo.text}`}
                disabled={busyId === todo.id}
                onClick={() => void handleToggle(todo)}
                className="mt-0.5 shrink-0 rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
              >
                {todo.done ? (
                  <CheckCircle2Icon className="size-4 text-primary" aria-hidden />
                ) : (
                  <CircleIcon className="size-4" aria-hidden />
                )}
              </button>

              {editingId === todo.id ? (
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <Label htmlFor={`${id}-edit`} className="sr-only">
                    编辑待办内容
                  </Label>
                  <Input
                    id={`${id}-edit`}
                    value={editDraft}
                    autoFocus
                    maxLength={MAX_TODO_TEXT_LENGTH}
                    className="min-w-40 flex-1"
                    onChange={(event) => setEditDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setEditingId(null);
                    }}
                  />
                  <TimePicker
                    value={editStart || null}
                    onChange={(next) => {
                      setEditStart(next ?? "");
                      if (next && editEnd && editEnd < next) setEditEnd("");
                    }}
                    placeholder="开始"
                    ariaLabel="开始时刻"
                    className="w-24"
                  />
                  <TimePicker
                    value={editEnd || null}
                    onChange={(next) => setEditEnd(next ?? "")}
                    placeholder="结束"
                    min={editStart || null}
                    ariaLabel="结束时刻"
                    className="w-24"
                  />
                  <Button
                    type="button"
                    size="icon-sm"
                    className="shrink-0"
                    disabled={busyId === todo.id}
                    onClick={() => void handleEditSave(todo)}
                  >
                    <CheckIcon aria-hidden />
                    <span className="sr-only">保存</span>
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="shrink-0"
                    onClick={() => setEditingId(null)}
                  >
                    <XIcon aria-hidden />
                    <span className="sr-only">取消</span>
                  </Button>
                </div>
              ) : (
                <>
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        "text-sm leading-relaxed break-words",
                        todo.done && "text-muted-foreground line-through",
                      )}
                    >
                      {todo.text}
                    </p>
                    {formatTimeRange(todo.startTime, todo.endTime) && (
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {formatTimeRange(todo.startTime, todo.endTime)}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={index === 0 || busyId !== null}
                      onClick={() => void handleMove(index, -1)}
                      title="上移"
                    >
                      <ArrowUpIcon aria-hidden />
                      <span className="sr-only">上移「{todo.text}」</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={index === todos.length - 1 || busyId !== null}
                      onClick={() => void handleMove(index, 1)}
                      title="下移"
                    >
                      <ArrowDownIcon aria-hidden />
                      <span className="sr-only">下移「{todo.text}」</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={busyId === todo.id}
                      onClick={() => startEdit(todo)}
                      title="编辑"
                    >
                      <PencilIcon aria-hidden />
                      <span className="sr-only">编辑「{todo.text}」</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-destructive hover:text-destructive"
                      disabled={busyId === todo.id}
                      onClick={() => setDeleteTarget(todo)}
                      title="删除"
                    >
                      <Trash2Icon aria-hidden />
                      <span className="sr-only">删除「{todo.text}」</span>
                    </Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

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
            <AlertDialogTitle>删除待办「{deleteTarget?.text}」？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后这条待办会从今天的清单里移除，此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleteTarget) void handleDelete(deleteTarget);
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
