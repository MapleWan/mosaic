"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { MAX_NOTE_CONTENT_LENGTH, MAX_TODO_TEXT_LENGTH, NOTE_COLORS, NOTE_COLOR_LABELS } from "@maple/shared";
import type { NoteColor, StickyNoteDto } from "@maple/shared";
import { ListChecksIcon, LoaderIcon, PinIcon, SearchIcon, StickyNoteIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import { createNote, deleteNote, updateNote } from "@/lib/api/notes";
import { CountScope, ReferenceButton } from "@/components/knowledge/reference-panel";
import { linksUpdated } from "@/lib/api/personal-knowledge";
import { createTodo } from "@/lib/api/journal";
import { toErrorMessage } from "@/lib/api/client";
import { formatRelative } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "cn";

/**
 * 便笺墙：/journal/notes 的回看与管理视图（速记主入口在左下角全局浮层）。
 *
 * - 数据只在组件态里维护，每次变更乐观合并服务端返回的 DTO；
 * - 编辑走 700ms 防抖自动保存，与日志面板（today-log-panel）同一套手感；
 * - 「转为待办」复用 POST /journal/todos，day 取服务端给出的今天；
 * - 先从墙上移除，撤销期结束或离开时才提交删除，撤销保留原 ID 与所有引用；
 * - 墙面质感（.note-wall）+ 胶带 / 图钉装饰都在 CSS 里，姿态同样由 dice 派生。
 */

/** 排序档位：置顶永远在前，与 API 的 orderBy 口径一致 */
type SortMode = "recent" | "oldest" | "color";

const SORT_LABELS: Record<SortMode, string> = {
  recent: "最近更新",
  oldest: "最早记录",
  color: "按颜色",
};

const AUTOSAVE_DELAY_MS = 700;

/**
 * 随机散布感：用 id 哈希 + 不同盐值派生每张卡的固定姿态——
 * 倾斜（±1.1°）、横向微偏移（±8px）、不规则下边距（0.9~2.3rem）。
 * 边距不再统一，整面墙的纵向节奏就错落开；全部落在 margin 上而
 * 不碰 transform，不与 hover 上浮互斥。比 nth-child 稳：筛选/排序
 * 后同一张卡不换姿势；也不存库，不像真钉板那样需要坐标。
 * 悬停/聚焦时回正，像把便签按平。
 */
function dice(id: string, salt: number): number {
  let hash = salt;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash);
}

function scatterFor(id: string): React.CSSProperties {
  return {
    "--tilt": `${((dice(id, 7) % 13) - 6) * 0.18}deg`,
    marginLeft: `${(dice(id, 17) % 17) - 8}px`,
    // 少数卡带一点负偏移，让相邻便签偶尔搭角，更像随手贴
    marginTop: dice(id, 41) % 4 === 0 ? "-6px" : undefined,
    marginBottom: `${(0.9 + (dice(id, 29) % 5) * 0.35).toFixed(2)}rem`,
  } as React.CSSProperties;
}

function sortNotes(notes: StickyNoteDto[], mode: SortMode): StickyNoteDto[] {
  const colorRank = (color: NoteColor) => Math.max(0, NOTE_COLORS.indexOf(color));
  const pinnedFirst = (a: StickyNoteDto, b: StickyNoteDto) =>
    Number(b.pinned) - Number(a.pinned);
  return [...notes].sort((a, b) => {
    const pin = pinnedFirst(a, b);
    if (pin !== 0) return pin;
    if (mode === "oldest") return a.createdAt.localeCompare(b.createdAt);
    if (mode === "color") {
      const byColor = colorRank(a.color) - colorRank(b.color);
      if (byColor !== 0) return byColor;
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

/** 命中搜索的正文片段高亮（大小写不敏感，整段只切一次） */
function highlight(content: string, query: string): React.ReactNode {
  const needle = query.trim().toLowerCase();
  if (!needle) return content;
  const hay = content.toLowerCase();
  const index = hay.indexOf(needle);
  if (index < 0) return content;
  return (
    <>
      {content.slice(0, index)}
      <mark className="rounded-sm bg-primary/20 px-0.5 text-inherit">
        {content.slice(index, index + needle.length)}
      </mark>
      {content.slice(index + needle.length)}
    </>
  );
}

export function NotesWall({
  initialNotes,
  today,
}: {
  initialNotes: StickyNoteDto[];
  /** 服务端 Asia/Shanghai 的今日（yyyy-MM-dd），转待办时作为 day */
  today: string;
}) {
  const router = useRouter();
  const [notes, setNotes] = React.useState(initialNotes);
  const [draft, setDraft] = React.useState("");
  const [draftColor, setDraftColor] = React.useState<NoteColor>("plain");
  const [savingDraft, setSavingDraft] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [colorFilter, setColorFilter] = React.useState<NoteColor | "all">("all");
  const [sortMode, setSortMode] = React.useState<SortMode>("recent");

  const patchNote = React.useCallback((next: StickyNoteDto) => {
    setNotes((prev) => prev.map((item) => (item.id === next.id ? next : item)));
  }, []);

  const visible = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = notes.filter((note) => {
      if (colorFilter !== "all" && note.color !== colorFilter) return false;
      if (needle && !note.content.toLowerCase().includes(needle)) return false;
      return true;
    });
    return sortNotes(filtered, sortMode);
  }, [notes, query, colorFilter, sortMode]);

  async function submitDraft(event?: React.FormEvent) {
    event?.preventDefault();
    const content = draft.trim();
    if (!content || savingDraft) return;
    setSavingDraft(true);
    try {
      const created = await createNote({ content, color: draftColor });
      setNotes((prev) => [created, ...prev]);
      setDraft("");
      toast.success("已记下");
    } catch (error) {
      toast.error(toErrorMessage(error, "便笺没存上，内容还留着"));
    } finally {
      setSavingDraft(false);
    }
  }

  async function togglePinned(note: StickyNoteDto) {
    try {
      patchNote(await updateNote(note.id, { pinned: !note.pinned }));
    } catch (error) {
      toast.error(toErrorMessage(error, "置顶操作失败"));
    }
  }

  async function changeColor(note: StickyNoteDto, color: NoteColor) {
    try {
      patchNote(await updateNote(note.id, { color }));
    } catch (error) {
      toast.error(toErrorMessage(error, "换色失败"));
    }
  }

  async function convertTodo(note: StickyNoteDto) {
    const text = note.content.split("\n")[0]?.trim().slice(0, MAX_TODO_TEXT_LENGTH);
    if (!text) return;
    try {
      await createTodo({ day: today, text });
      toast.success("已转为今日待办", {
        action: { label: "去待办", onClick: () => router.push("/journal/todos") },
      });
    } catch (error) {
      toast.error(toErrorMessage(error, "转待办失败"));
    }
  }

  const pendingDeletes = React.useRef(new Map<string, () => void>());
  React.useEffect(() => {
    const pending = pendingDeletes.current;
    const finish = () => pending.forEach((commit) => commit());
    window.addEventListener("pagehide", finish);
    return () => {
      window.removeEventListener("pagehide", finish);
      finish();
    };
  }, []);

  function removeNote(note: StickyNoteDto) {
    const pending = pendingDeletes.current;
    if (pending.has(note.id)) return;
    setNotes((prev) => prev.filter((item) => item.id !== note.id));
    const restore = () => setNotes((prev) => [note, ...prev.filter((n) => n.id !== note.id)]);
    function commit() {
      if (!pending.delete(note.id)) return;
      window.clearTimeout(timer);
      toast.dismiss(notice);
      void deleteNote(note.id).then(linksUpdated).catch((error) => {
        restore();
        toast.error(toErrorMessage(error, "删除失败"));
      });
    }
    pending.set(note.id, commit);
    const timer = window.setTimeout(commit, 6000);
    const notice = toast("已从便笺墙移除", {
      description: "6 秒后或离开页面时删除便笺和关联。",
      duration: Infinity,
      onDismiss: commit,
      action: {
        label: "撤销",
        onClick: () => {
          if (!pending.delete(note.id)) return;
          window.clearTimeout(timer);
          restore();
          toast.success("已恢复便笺和原有关联");
        },
      },
    });
  }

  return (
    <section aria-label="便笺墙" className="pb-24">
      {/* 速记条：与左下角浮层同一个动作，在墙页里顺手补一条 */}
      <form
        onSubmit={submitDraft}
        className="glass-bar-inline mb-5 flex items-end gap-2 p-2 pl-3.5 max-sm:flex-col max-sm:items-stretch max-sm:gap-1 max-sm:p-2.5"
      >
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submitDraft();
            }
          }}
          rows={1}
          maxLength={MAX_NOTE_CONTENT_LENGTH}
          placeholder="记点什么…… Enter 存进墙上，Shift+Enter 换行"
          className="max-h-40 min-h-[5.5rem] flex-1 resize-none bg-transparent py-2 text-sm leading-6 outline-none placeholder:text-muted-foreground max-sm:min-h-[7rem]"
        />
        <div className="flex items-center gap-1.5 pb-2 max-sm:justify-end max-sm:pb-0">
          {NOTE_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={NOTE_COLOR_LABELS[color]}
              title={NOTE_COLOR_LABELS[color]}
              aria-pressed={draftColor === color}
              onClick={() => setDraftColor(color)}
              className={cn(
                "note-swatch size-4 rounded-full",
                draftColor === color && "ring-2 ring-ring ring-offset-2 ring-offset-background",
              )}
              data-note-color={color}
            />
          ))}
          <Button
            type="submit"
            size="sm"
            disabled={!draft.trim() || savingDraft}
            className="mb-0.5 ml-1 gap-1.5"
          >
            {savingDraft ? <LoaderIcon className="size-3.5 animate-spin" aria-hidden /> : <StickyNoteIcon className="size-3.5" aria-hidden />}
            记下
          </Button>
        </div>
      </form>

      {/* 工具行：搜索 / 颜色筛选 / 排序 */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="glass-bar-inline flex items-center gap-2 px-3 py-1.5">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索便笺"
            className="w-40 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              ✕
            </button>
          )}
        </div>

        <div className="glass-bar-inline flex items-center gap-1 p-1">
          <button
            type="button"
            aria-pressed={colorFilter === "all"}
            onClick={() => setColorFilter("all")}
            className="bar-pill !px-2.5 !py-1 text-xs"
            data-active={colorFilter === "all" || undefined}
          >
            全部
          </button>
          {NOTE_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              title={NOTE_COLOR_LABELS[color]}
              aria-label={`筛选${NOTE_COLOR_LABELS[color]}便笺`}
              aria-pressed={colorFilter === color}
              onClick={() => setColorFilter(colorFilter === color ? "all" : color)}
              className={cn(
                "note-swatch size-5 rounded-full",
                colorFilter === color && "ring-2 ring-ring ring-offset-1 ring-offset-background",
              )}
              data-note-color={color}
            />
          ))}
        </div>

        <div className="glass-bar-inline ml-auto flex items-center gap-1 p-1">
          {(Object.keys(SORT_LABELS) as SortMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={sortMode === mode}
              onClick={() => setSortMode(mode)}
              className="bar-pill !px-2.5 !py-1 text-xs"
              data-active={sortMode === mode || undefined}
            >
              {SORT_LABELS[mode]}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="glass-panel flex flex-col items-center gap-2 rounded-[var(--radius-lg)] px-6 py-16 text-center">
          <StickyNoteIcon className="size-8 text-muted-foreground/60" aria-hidden />
          <p className="text-sm text-muted-foreground">
            {notes.length === 0
              ? "还没有便笺。左下角的便签按钮，或上面那条速记框，三秒记下一个念头。"
              : "没有符合条件的便笺，换个关键词或颜色试试。"}
          </p>
        </div>
      ) : (
        /* 墙面容器：padding 刻意不对称——顶部宽给胶带 / 图钉让位，右缘比左缘
           松一档，底部留足呼吸位（卡片自带不规则下边距，再收太紧会显得贴边），
           四边不匀才像随手贴的墙，而不是排版整齐的盒子 */
        <div className="note-wall pt-7 pr-6 pb-5 pl-5 sm:pt-8 sm:pr-8 sm:pb-6 sm:pl-6">
          <div className="columns-1 gap-4 md:columns-2 xl:columns-3">
            <CountScope type="note">
              {visible.map((note) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  query={query}
                  onPatch={patchNote}
                  onTogglePin={() => void togglePinned(note)}
                  onChangeColor={(color) => void changeColor(note, color)}
                  onConvert={() => void convertTodo(note)}
                  onRemove={() => removeNote(note)}
                />
              ))}
            </CountScope>
          </div>
        </div>
      )}
    </section>
  );
}

function NoteCard({
  note,
  query,
  onPatch,
  onTogglePin,
  onChangeColor,
  onConvert,
  onRemove,
}: {
  note: StickyNoteDto;
  query: string;
  onPatch: (next: StickyNoteDto) => void;
  onTogglePin: () => void;
  onChangeColor: (color: NoteColor) => void;
  onConvert: () => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState(note.content);
  const [status, setStatus] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const timer = React.useRef<number | null>(null);
  const latest = React.useRef(note.content);
  const saved = React.useRef(note.content);
  const saveChain = React.useRef(Promise.resolve());
  const revision = React.useRef(0);
  latest.current = editing ? text : note.content;

  function clearTimer() {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }

  React.useEffect(() => clearTimer, []);

  // 防抖保存可能正在路上。让失焦保存排在它后面，关联入口只在末次保存完成后启用。
  function persist(content: string, exiting: boolean) {
    const version = ++revision.current;
    setStatus("saving");
    saveChain.current = saveChain.current.then(async () => {
      if (content !== saved.current) {
        const next = await updateNote(note.id, { content });
        saved.current = next.content;
        onPatch(next);
      }
      if (version === revision.current) setStatus("saved");
    }).catch((error) => {
      if (version !== revision.current) return;
      setStatus("error");
      if (exiting) {
        setEditing(true);
        toast.error(toErrorMessage(error, "保存便笺失败"));
      }
    });
  }

  function onTextChange(value: string) {
    setText(value);
    revision.current++;
    setStatus("saving");
    clearTimer();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      const content = latest.current.trim();
      if (!content) {
        setStatus("error");
        return;
      }
      persist(content, false);
    }, AUTOSAVE_DELAY_MS);
  }

  function stopEditing() {
    clearTimer();
    // 退出编辑前把未落盘的改动立即写掉，不让 700ms 窗口里的字蒸发
    const content = latest.current.trim();
    if (content) persist(content, true);
    else setStatus("idle");
    setEditing(false);
  }

  const statusText =
    status === "saving" ? "保存中…" : status === "saved" ? "已自动保存" : status === "error" ? "保存失败" : null;

  /* 贴墙姿态：置顶 = 图钉；其余按 id 哈希在居中胶带 / 双角胶带 / 单角胶带里三选一，
     与 scatterFor 同一套 dice，筛选排序后不换贴法 */
  const tapePose = dice(note.id, 53) % 3;

  return (
    <article
      id={`note-${note.id}`}
      data-note-color={note.color}
      data-pinned={note.pinned || undefined}
      style={scatterFor(note.id)}
      className={cn(
        "note-paper group relative scroll-mt-28 break-inside-avoid target:ring-2 target:ring-primary rounded-[calc(var(--radius-lg)-2px)] p-3.5",
        "rotate-[var(--tilt)] hover:rotate-0 group-focus-within:rotate-0",
        "hover:z-10 hover:-translate-y-0.5",
      )}
    >
      {note.pinned ? (
        <span aria-hidden className="note-pin" />
      ) : tapePose === 0 ? (
        <span aria-hidden className="note-tape" />
      ) : tapePose === 1 ? (
        <>
          <span aria-hidden className="note-tape" data-tape="left" />
          <span aria-hidden className="note-tape" data-tape="right" />
        </>
      ) : (
        <span aria-hidden className="note-tape" data-tape="left" />
      )}
      <header className="mb-1.5 flex min-h-6 items-center gap-2 text-xs text-muted-foreground">
        <time dateTime={note.updatedAt}>{formatRelative(note.updatedAt)}</time>
        {note.pinned && (
          <span className="inline-flex items-center gap-0.5 font-medium text-foreground/70">
            <PinIcon className="size-3 fill-current" aria-hidden />
            置顶
          </span>
        )}
        {statusText && (editing || status === "saving") && (
          <span className={cn(status === "error" && "text-destructive")}>{statusText}</span>
        )}
        <div className="ml-auto flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
          <CardAction
            label={note.pinned ? "取消置顶" : "置顶"}
            onClick={onTogglePin}
          >
            <PinIcon className={cn("size-3.5", note.pinned && "fill-current")} aria-hidden />
          </CardAction>
          <Popover>
            <PopoverTrigger asChild>
              <CardAction label="换纸色">
                <span className="note-swatch size-3.5 rounded-full" data-note-color={note.color} />
              </CardAction>
            </PopoverTrigger>
            <PopoverContent align="end" side="top" className="w-auto gap-1.5 p-2">
              <div className="flex items-center gap-2">
                {NOTE_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    title={NOTE_COLOR_LABELS[color]}
                    aria-label={NOTE_COLOR_LABELS[color]}
                    aria-pressed={note.color === color}
                    onClick={() => onChangeColor(color)}
                    className={cn(
                      "note-swatch size-5 rounded-full",
                      note.color === color && "ring-2 ring-ring ring-offset-1 ring-offset-popover",
                    )}
                    data-note-color={color}
                  />
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <CardAction label="转为今日待办" onClick={onConvert}>
            <ListChecksIcon className="size-3.5" aria-hidden />
          </CardAction>
          <CardAction label="删除" onClick={onRemove} danger>
            <Trash2Icon className="size-3.5" aria-hidden />
          </CardAction>
        </div>
      </header>

      {editing ? (
        <>
          <textarea
            autoFocus
            value={text}
            maxLength={MAX_NOTE_CONTENT_LENGTH}
            onChange={(event) => onTextChange(event.target.value)}
            onBlur={stopEditing}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                stopEditing();
              }
            }}
            className={cn(
              "w-full resize-none rounded-md border border-input/60 bg-background/60 p-2 text-sm leading-6 outline-none",
              "focus-visible:ring-2 focus-visible:ring-ring",
            )}
            style={{ minHeight: "6rem" }}
          />
          <p className="mt-1 text-right text-[0.65rem] text-muted-foreground">
            {text.length}/{MAX_NOTE_CONTENT_LENGTH} · Esc 完成
          </p>
        </>
      ) : (
        <button
          type="button"
          disabled={status === "saving"}
          onClick={() => {
            setText(note.content);
            setEditing(true);
          }}
          className="w-full whitespace-pre-wrap text-left text-sm leading-6 text-foreground/90"
          aria-label="点开编辑便笺"
        >
          {highlight(note.content, query)}
        </button>
      )}
      <footer className="mt-3 border-t border-current/10 pt-1.5 text-muted-foreground">
        <ReferenceButton source={{ type: "note", id: note.id }} label={note.content} disabled={editing || status === "saving"} />
      </footer>
    </article>
  );
}

function CardAction({
  label,
  danger,
  className,
  children,
  ...props
}: React.ComponentProps<"button"> & {
  label: string;
  danger?: boolean;
}) {
  // 换色那项被 PopoverTrigger asChild 包裹：必须把 Radix 注入的 ref /
  // aria / data-state 全量透传到 button（React 19 里 ref 就是普通 prop），
  // 只挑已知 props 会让弹层拿不到锚点，点了没反应。
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={cn(
        "flex size-6 items-center justify-center rounded-md text-muted-foreground",
        "transition-colors hover:bg-foreground/8 hover:text-foreground",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        danger && "hover:bg-destructive/10 hover:text-destructive",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
