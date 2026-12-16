"use client";

import * as React from "react";
import {
  CheckCircle2Icon,
  CheckIcon,
  CircleIcon,
  LayersIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";

import { TimePicker } from "@/components/journal/time-picker";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toErrorMessage } from "@/lib/api/client";
import { createTodo, deleteTodo, updateTodo } from "@/lib/api/journal";
import { formatDateTime } from "@/lib/format";
import { formatTimeRange, sortTodosByTime, toMinutes } from "@/lib/journal-time";
import { cn } from "@/lib/utils";
import {
  MAX_TODO_TEXT_LENGTH,
  type DailyEntryDto,
  type TodoItemDto,
  type UpdateTodoInput,
} from "@maple/shared";

import { formatDayLabel, weekdayLabel } from "./journal-day";

type DayTimelineProps = {
  day: string;
  entry: DailyEntryDto | null;
  today: string;
};

/** 一组时间上互相重叠的待办：它们是「同时进行」的安排 */
type ParallelGroup = {
  /** 组内待办 id（按开始时刻排序） */
  ids: string[];
  /** 组内条数 */
  size: number;
  /** 组内时间跨度，如 "09:30 – 11:00" */
  label: string;
  /** 组内最早开始 / 最晚结束的分钟数 */
  minStart: number;
  maxEnd: number;
};

/**
 * 把时间上互相重叠的待办分成并行组。
 *
 * 扫描线：按开始时刻排序，维护当前组的最晚结束时刻 maxEnd；
 * 下一条的开始时刻早于 maxEnd 就并入当前组（首尾相接不算重叠），否则另起一组。
 * 只有 2 条以上的组才是真正的并行，单条的组不入表。
 */
function findParallelGroups(todos: readonly TodoItemDto[]): Map<string, ParallelGroup> {
  const sorted = todos
    .filter((todo) => todo.startTime)
    .sort((a, b) => (toMinutes(a.startTime) ?? 0) - (toMinutes(b.startTime) ?? 0));

  const raw: { ids: string[]; minStart: number; maxEnd: number }[] = [];
  let current: { ids: string[]; minStart: number; maxEnd: number } | null = null;

  for (const todo of sorted) {
    const start = toMinutes(todo.startTime) ?? 0;
    // 只填了开始时刻的按 1 分钟算，与 rangesOverlap 的口径一致
    const end = Math.max(toMinutes(todo.endTime) ?? start, start + 1);
    if (current && start < current.maxEnd) {
      current.ids.push(todo.id);
      current.maxEnd = Math.max(current.maxEnd, end);
    } else {
      current = { ids: [todo.id], minStart: start, maxEnd: end };
      raw.push(current);
    }
  }

  const groups = new Map<string, ParallelGroup>();
  for (const group of raw) {
    if (group.ids.length < 2) continue;
    const parallel: ParallelGroup = {
      ids: group.ids,
      size: group.ids.length,
      minStart: group.minStart,
      maxEnd: group.maxEnd,
      label: `${formatMinutes(group.minStart)} – ${formatMinutes(group.maxEnd)}`,
    };
    for (const id of group.ids) groups.set(id, parallel);
  }
  return groups;
}

/**
 * 「现在」应当插在第几条之后：取最后一条「开始时刻不晚于现在」的条目位置。
 * 早于第一条就插在最前，晚于全部就插在最后。
 *
 * 若落点正好在并行组中间，把指示线推到该组末尾，避免把一组同时进行的安排切开。
 */
function nowInsertIndex(
  timed: readonly TodoItemDto[],
  nowMinutes: number,
  groups: Map<string, ParallelGroup>,
): number {
  let index = 0;
  timed.forEach((todo, position) => {
    const start = toMinutes(todo.startTime);
    if (start !== null && start <= nowMinutes) index = position + 1;
  });

  const next = timed[index];
  if (!next) return index;
  const group = groups.get(next.id);
  if (!group) return index;
  const lastInGroup = timed.findIndex((todo) => todo.id === group.ids[group.ids.length - 1]);
  return lastInGroup >= 0 ? lastInGroup + 1 : index;
}

/** 取浏览器当前时刻（按 Asia/Shanghai，与服务端口径一致），返回分钟数 */
function shanghaiNowMinutes(): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

/** 分钟数 → HH:mm */
function formatMinutes(minutes: number): string {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * 某一天的时间轴（可交互）。
 *
 * 只回答「这一天按时间怎么排」：按开始时刻从早到晚列出待办，同一时间段可以有多条并行安排，
 * 逐条并列显示并标出「并行」，不做合并也不互相覆盖——日视图网格会把重叠的条目挤成一条，
 * 列表式不会。
 *
 * 总览页可以直接改：勾选、改文案、调整时间段、删除，也能直接给这一天新增待办。
 * 写操作立即落库（POST/PATCH/DELETE /journal/todos），本地做乐观更新，失败回滚并 toast；
 * 成功后 router.refresh() 让总览页的统计条跟上。
 *
 * 日志正文不在这里：它在下方独立的「工作日志」卡片里按 Markdown 渲染。
 */
export function DayTimeline({ day, entry, today }: DayTimelineProps) {
  const id = React.useId();
  const router = useRouter();

  const [todos, setTodos] = React.useState<TodoItemDto[]>(entry?.todos ?? []);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState("");
  const [editStart, setEditStart] = React.useState("");
  const [editEnd, setEditEnd] = React.useState("");
  const [addOpen, setAddOpen] = React.useState(false);
  const [addDraft, setAddDraft] = React.useState("");
  const [addStart, setAddStart] = React.useState("");
  const [addEnd, setAddEnd] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const [now, setNow] = React.useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<TodoItemDto | null>(null);

  // 服务端刷新后把最新待办同步进来（refresh 会换掉 entry 对象）
  React.useEffect(() => {
    setTodos(entry?.todos ?? []);
  }, [entry]);

  // 「现在」指示线：客户端挂载后才取时间，避免服务端渲染与客户端不一致
  React.useEffect(() => {
    const tick = () => setNow(shanghaiNowMinutes());
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const todosRef = React.useRef(todos);
  React.useEffect(() => {
    todosRef.current = todos;
  }, [todos]);

  const ordered = React.useMemo(() => sortTodosByTime(todos), [todos]);
  const timed = ordered.filter((todo) => todo.startTime);
  const unscheduled = ordered.filter((todo) => !todo.startTime);
  const parallelGroups = React.useMemo(() => findParallelGroups(timed), [timed]);
  const parallelGroupCount = React.useMemo(
    () => new Set(Array.from(parallelGroups.values()).map((group) => group.ids[0])).size,
    [parallelGroups],
  );
  const doneCount = todos.filter((todo) => todo.done).length;

  /** 写操作成功后刷新服务端数据，让统计条与其它区块保持一致 */
  function refresh() {
    router.refresh();
  }

  async function handleToggle(todo: TodoItemDto) {
    if (busyId) return;
    setBusyId(todo.id);
    const snapshot = todosRef.current;
    setTodos(snapshot.map((item) => (item.id === todo.id ? { ...item, done: !todo.done } : item)));

    try {
      const updated = await updateTodo(todo.id, { done: !todo.done });
      setTodos(todosRef.current.map((item) => (item.id === updated.id ? updated : item)));
      refresh();
    } catch (error) {
      toast.error(toErrorMessage(error));
      setTodos(snapshot);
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
      const updated = await updateTodo(todo.id, patch);
      setTodos(todosRef.current.map((item) => (item.id === updated.id ? updated : item)));
      setEditingId(null);
      refresh();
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
    setTodos(snapshot.filter((item) => item.id !== todo.id));

    try {
      await deleteTodo(todo.id);
      refresh();
    } catch (error) {
      toast.error(toErrorMessage(error));
      setTodos(snapshot);
    } finally {
      setBusyId(null);
    }
  }

  async function handleAdd(event: React.FormEvent) {
    event.preventDefault();
    const text = addDraft.trim();
    if (!text || adding) return;

    const startTime = addStart || null;
    const endTime = addEnd || null;
    if (startTime && endTime && endTime < startTime) {
      toast.error("结束时刻不能早于开始时刻");
      return;
    }

    setAdding(true);
    try {
      const created = await createTodo({ day, text, startTime, endTime });
      setTodos([...todosRef.current, created]);
      setAddDraft("");
      setAddStart("");
      setAddEnd("");
      setAddOpen(false);
      refresh();
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setAdding(false);
    }
  }

  const showNow = day === today && now !== null && timed.length > 0;
  const nowIndex = showNow ? nowInsertIndex(timed, now as number, parallelGroups) : -1;

  /**
   * 编辑 / 删除按钮组。
   *
   * 窄屏放卡片末尾（常驻可见，触屏没有 hover）；sm 以上贴在正文行右侧，
   * 悬停 / 聚焦才显形——桌面端这两颗按钮是噪声，平时藏起来。
   */
  function renderActions(todo: TodoItemDto, className?: string) {
    return (
      <span className={cn("flex shrink-0 items-center gap-0.5", className)}>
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
      </span>
    );
  }

  /** 一条待办（排期与未排期共用）；timed 才显示时间刻度 */
  function renderTodo(todo: TodoItemDto, options: { timed: boolean }) {
    const isEditing = editingId === todo.id;
    const endMinutes = toMinutes(todo.endTime);
    const startMinutes = toMinutes(todo.startTime);
    // 已经过去的安排弱化显示，「现在」之后的一律不弱化
    const isPast =
      day === today &&
      now !== null &&
      (endMinutes !== null ? endMinutes < now : startMinutes !== null && startMinutes < now);
    const timeLabel = options.timed ? formatTimeRange(todo.startTime, todo.endTime) : null;
    const group = options.timed ? parallelGroups.get(todo.id) : undefined;
    // 窄屏不占左侧时间列，改在卡片里补一条时间标签（未排期的写「待排」）
    const inlineTimeLabel = options.timed ? timeLabel : "待排";

    return (
      <li key={todo.id} className="group/todo relative flex gap-2 sm:gap-3">
        <span
          className={cn(
            "hidden w-28 shrink-0 pt-2.5 text-right font-mono text-xs whitespace-nowrap tabular-nums sm:block",
            isPast ? "text-muted-foreground/70" : "text-muted-foreground",
          )}
        >
          {timeLabel ?? "待排"}
        </span>

        <span aria-hidden className="relative w-3 shrink-0">
          {group ? (
            // 并行组内：每条自己一小段轴线，不与同组其它条目连成一片
            <span className="absolute top-0 left-1/2 h-3.5 w-px -translate-x-1/2 bg-primary/50" />
          ) : (
            <span className="absolute inset-y-0 left-1/2 w-px bg-border/70" />
          )}
          <span
            className={cn(
              "absolute top-2.5 left-1/2 size-2 -translate-x-1/2 rounded-full ring-2 ring-background transition-colors",
              todo.done
                ? "bg-primary"
                : group
                  ? "bg-card ring-2 ring-primary/60"
                  : "bg-card ring-border",
            )}
          />
        </span>

        <div className="min-w-0 flex-1 pb-2">
          {isEditing ? (
            <div className="timeline-row-in flex flex-wrap items-center gap-2 rounded-[var(--radius-lg)] border border-border/60 bg-card/60 px-3 py-2">
              <Label htmlFor={`${id}-edit-${todo.id}`} className="sr-only">
                编辑待办内容
              </Label>
              <Input
                id={`${id}-edit-${todo.id}`}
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
            <div
              className={cn(
                "group/todo-card relative rounded-[var(--radius-lg)] border bg-card/40 px-3 py-2 transition-colors hover:bg-card/70",
                group
                  ? "border-primary/30 bg-primary/5 hover:border-primary/50"
                  : "border-border/50 hover:border-border",
                isPast && "opacity-60",
              )}
            >
              {group ? (
                // 并行组：用左侧主色条把同一组的条目串起来
                <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary" />
              ) : (
                !todo.done &&
                !isPast && (
                  <span
                    aria-hidden
                    className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary/60"
                  />
                )
              )}
              <div className="flex items-start gap-2">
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
                    <CheckCircle2Icon className="size-4 text-primary motion-check" aria-hidden />
                  ) : (
                    <CircleIcon className="size-4" aria-hidden />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-sm leading-relaxed break-words",
                      todo.done && "text-muted-foreground line-through",
                    )}
                  >
                    {todo.text}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    {/* 窄屏：左侧时间列不占位了，时间改在卡片里补一条 */}
                    <span className="font-mono text-[0.7rem] tabular-nums text-muted-foreground sm:hidden">
                      {inlineTimeLabel}
                    </span>
                    {group && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-1.5 py-0.5 text-[0.68rem] font-medium text-primary">
                        <span className="inline-flex size-3.5 items-center justify-center rounded-full bg-primary text-[0.58rem] font-semibold text-primary-foreground">
                          {group.ids.indexOf(todo.id) + 1}
                        </span>
                        同时进行
                      </span>
                    )}
                    {/* 窄屏：操作按钮跟在标签行末尾，文字因此能占满整行 */}
                    <span className="ml-auto sm:hidden">{renderActions(todo)}</span>
                  </div>
                </div>

                {/* sm 以上：操作按钮贴在正文行右侧，悬停 / 聚焦才显形 */}
                <span className="hidden sm:block">
                  {renderActions(
                    todo,
                    "transition-opacity sm:opacity-0 sm:group-hover/todo-card:opacity-100 sm:group-focus-within/todo-card:opacity-100",
                  )}
                </span>
              </div>
            </div>
          )}
        </div>
      </li>
    );
  }

  return (
    <article className="glass-panel p-4 sm:p-6">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="font-serif text-base font-medium tracking-tight sm:text-lg">
          {formatDayLabel(day)}
        </h3>
        <span className="text-xs text-muted-foreground">{weekdayLabel(day)}</span>
        {day === today && <Badge variant="outline">今天</Badge>}
        {entry?.checkedIn && <Badge variant="secondary">已打卡</Badge>}
        {entry && (
          <span className="ml-auto text-[0.7rem] text-muted-foreground">
            更新于 {formatDateTime(entry.updatedAt)}
          </span>
        )}
      </header>

      <p className="mt-4 text-xs text-muted-foreground">
        {todos.length === 0
          ? "这一天还没有安排，直接在下面加一条。"
          : `待办 ${doneCount}/${todos.length} 已完成${
              timed.length > 0 ? ` · 排期 ${timed.length} 条` : ""
            }${parallelGroupCount > 0 ? ` · 并行 ${parallelGroupCount} 组` : ""}`}
      </p>

      {timed.length > 0 && (
        <ol className="mt-3">
          {timed.map((todo, index) => {
            const group = parallelGroups.get(todo.id);
            const isGroupStart = group ? group.ids[0] === todo.id : false;
            return (
              <React.Fragment key={todo.id}>
                {index === nowIndex && <NowMarker minutes={now as number} />}
                {isGroupStart && group && <ParallelGroupTrack group={group} todos={todos} />}
                {renderTodo(todo, { timed: true })}
              </React.Fragment>
            );
          })}
          {nowIndex >= timed.length && <NowMarker minutes={now as number} />}
        </ol>
      )}

      {unscheduled.length > 0 && (
        <div className={timed.length > 0 ? "mt-2" : "mt-3"}>
          <p className="text-xs text-muted-foreground">未排时间 {unscheduled.length} 条</p>
          <ol className="mt-2">
            {unscheduled.map((todo) => renderTodo(todo, { timed: false }))}
          </ol>
        </div>
      )}

      <div className="mt-1 border-t border-border/60 pt-3">
        {addOpen ? (
          <form onSubmit={handleAdd} className="timeline-row-in flex flex-wrap items-center gap-2">
            <Label htmlFor={`${id}-add`} className="sr-only">
              新增待办
            </Label>
            <Input
              id={`${id}-add`}
              value={addDraft}
              autoFocus
              maxLength={MAX_TODO_TEXT_LENGTH}
              placeholder="这一天要做的一件事…"
              className="min-w-40 flex-1"
              onChange={(event) => setAddDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setAddOpen(false);
              }}
            />
            <TimePicker
              value={addStart || null}
              onChange={(next) => {
                setAddStart(next ?? "");
                if (next && addEnd && addEnd < next) setAddEnd("");
              }}
              placeholder="开始"
              ariaLabel="开始时刻（可不选）"
              className="w-24"
            />
            <TimePicker
              value={addEnd || null}
              onChange={(next) => setAddEnd(next ?? "")}
              placeholder="结束"
              min={addStart || null}
              ariaLabel="结束时刻（可不选）"
              className="w-24"
            />
            <Button type="submit" size="sm" className="shrink-0 rounded-full" disabled={adding || !addDraft.trim()}>
              {adding ? <Loader2Icon className="animate-spin" aria-hidden /> : <PlusIcon aria-hidden />}
              添加
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-full"
              onClick={() => setAddOpen(false)}
            >
              取消
            </Button>
          </form>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => setAddOpen(true)}
          >
            <PlusIcon aria-hidden />
            添加待办
          </Button>
        )}
      </div>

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
              删除后这条待办会从当天的安排里移除，此操作不可撤销。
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
    </article>
  );
}

/**
 * 并行组轨道行：一条带时刻刻度的最大跨度主线，加上组内每条各自的时间线。
 *
 * 主线代表这一组的整体占用跨度（最早开始 → 最晚结束），两端标出时刻，中间有细分刻度；
 * 每条待办各占一行泳道，左侧是它自己的时间范围，右侧在线上按比例画出时段并带序号，
 * 与下方列表里的条目序号一一对应。
 * 列宽与下方条目行一致（时间列 / 轴列 / 内容区），所以时间能上下对齐看。
 */
function ParallelGroupTrack({
  group,
  todos,
}: {
  group: ParallelGroup;
  todos: readonly TodoItemDto[];
}) {
  const span = Math.max(group.maxEnd - group.minStart, 1);
  const members = group.ids
    .map((id) => todos.find((todo) => todo.id === id))
    .filter((todo): todo is TodoItemDto => Boolean(todo));

  return (
    <li className="pb-2">
      {/* 组标题：几条并行 + 整组跨度 */}
      <div className="flex items-start gap-2 sm:gap-3">
        <span className="hidden w-28 shrink-0 sm:block" />
        <span aria-hidden className="w-3 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-2 py-0.5 text-[0.68rem] font-medium text-primary">
            <LayersIcon className="size-3" aria-hidden />
            {group.size} 条并行
          </span>
          <span className="font-mono text-[0.65rem] text-muted-foreground">
            最大跨度 {formatMinutes(group.minStart)} – {formatMinutes(group.maxEnd)}
          </span>
        </div>
      </div>

      {/* 最大跨度主线：两端是组的开始与结束，中间有细分刻度 */}
      <div className="mt-4 flex items-start gap-2 sm:gap-3">
        <span className="hidden w-28 shrink-0 sm:block" />
        <span aria-hidden className="w-3 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between font-mono text-[0.62rem] text-muted-foreground">
            <span>{formatMinutes(group.minStart)}</span>
            <span>{formatMinutes(group.maxEnd)}</span>
          </div>
          <div className="relative mt-1 h-2.5">
            <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-primary/30" />
            {[0.25, 0.5, 0.75].map((position) => (
              <span
                key={position}
                className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-primary/25"
                style={{ left: `${position * 100}%` }}
              />
            ))}
            <span className="absolute top-0 left-0 h-2.5 w-px bg-primary/45" />
            <span className="absolute top-0 right-0 h-2.5 w-px bg-primary/45" />
          </div>
        </div>
      </div>

      {/* 每条待办各自的时间线：时间写在条上，序号在条前面 */}
      <div className="mt-2">
        {members.map((todo, index) => {
          const start = toMinutes(todo.startTime) ?? group.minStart;
          const end = Math.max(toMinutes(todo.endTime) ?? start, start + 1);
          const left = ((start - group.minStart) / span) * 100;
          const width = Math.max(((end - start) / span) * 100, 2);
          return (
            <div key={todo.id} className="flex items-start gap-2 sm:gap-3">
              <span className="hidden w-28 shrink-0 sm:block" />
              <span aria-hidden className="w-3 shrink-0" />
              <span className="relative h-6 flex-1">
                {/* 序号：紧贴条形起点前面 */}
                <span
                  className="absolute top-2 inline-flex size-4 items-center justify-center rounded-full bg-primary text-[0.6rem] font-semibold text-primary-foreground"
                  style={{ left: `calc(${left}% - 22px)` }}
                >
                  {index + 1}
                </span>
                {/* 条形：时间写在条上，最小宽度保证文字放得下 */}
                <span
                  className="absolute top-1.5 flex h-5 items-center justify-start whitespace-nowrap rounded-md bg-primary/15 px-1.5 font-mono text-[0.62rem] font-medium text-primary"
                  style={{ left: `${left}%`, width: `max(${width}%, 76px)` }}
                  title={`${formatMinutes(start)} – ${formatMinutes(end)} ${todo.text}`}
                >
                  {formatTimeRange(todo.startTime, todo.endTime)}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </li>
  );
}

/**
 * 「现在」标记：横跨整条时间轴的一道主色线 + 时刻标签。
 * 放在时间轴上，扫一眼就知道今天走到哪儿了。
 */
function NowMarker({ minutes }: { minutes: number }) {
  return (
    <li aria-hidden className="timeline-now relative flex items-center gap-2 sm:gap-3">
      <span className="hidden w-28 shrink-0 text-right font-mono text-[0.62rem] font-medium tracking-wide text-primary sm:block">
        现在
      </span>
      <span className="relative w-3 shrink-0">
        <span className="absolute inset-y-0 left-1/2 w-px bg-primary/50" />
        <span className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_0_3px_var(--background)]" />
      </span>
      <span className="relative flex-1">
        <span className="timeline-now-line absolute inset-x-0 top-1/2 h-px bg-primary/45" />
        <span className="absolute top-1/2 right-0 -translate-y-1/2 rounded-full bg-primary/90 px-1.5 py-0.5 font-mono text-[0.6rem] text-primary-foreground">
          {/* 窄屏没有左侧的「现在」刻度，标签里自己写清楚 */}
          <span className="sm:hidden">现在 </span>
          {formatMinutes(minutes)}
        </span>
      </span>
    </li>
  );
}