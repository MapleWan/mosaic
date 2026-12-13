"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MAX_NOTE_CONTENT_LENGTH, NOTE_COLORS, NOTE_COLOR_LABELS } from "@maple/shared";
import type { NoteColor, StickyNoteDto } from "@maple/shared";
import { ArrowUpRightIcon, LoaderIcon, StickyNoteIcon } from "lucide-react";
import { toast } from "sonner";

import { createNote, listNotes } from "@/lib/api/notes";
import { toErrorMessage } from "@/lib/api/client";
import { formatRelative } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "cn";

/**
 * 左下角全局速记浮层：与右下角智能体按钮（agent-launcher）对称。
 *
 * 便笺的价值在「三秒接住念头」，所以入口不藏在 /journal/notes 里，
 * 任何页面点一下就能写；Enter 即存且不关面板，连记多条不打断思路。
 * 已经在便笺墙页时不再渲染——那页顶部自带同款速记条。
 */
export function NotesLauncher() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [color, setColor] = React.useState<NoteColor>("plain");
  const [saving, setSaving] = React.useState(false);
  const [recent, setRecent] = React.useState<StickyNoteDto[] | null>(null);

  // 今日计数角标：只在组件挂载后拉一次全量（上限 500，就一个 GET）
  const [todayCount, setTodayCount] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    void listNotes()
      .then((notes) => {
        if (cancelled) return;
        setRecent(notes.slice(0, 3));
        const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
        setTodayCount(
          notes.filter((note) =>
            new Date(note.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }) === today,
          ).length,
        );
      })
      .catch(() => {
        // 未登录 / 后端不可达：FAB 留着，点开时再暴露错误
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    const content = draft.trim();
    if (!content || saving) return;
    setSaving(true);
    try {
      const created = await createNote({ content, color });
      setDraft("");
      setRecent((prev) => [created, ...(prev ?? []).filter((item) => item.id !== created.id)].slice(0, 3));
      setTodayCount((count) => count + 1);
      toast.success("已记下", {
        action: { label: "查看", onClick: () => router.push("/journal/notes") },
      });
    } catch (error) {
      toast.error(toErrorMessage(error, "便笺没存上，内容还留着"));
    } finally {
      setSaving(false);
    }
  }

  // 已经在便笺墙里，不再挂一个跳到自己的按钮（同 agent-launcher 的口径）
  if (pathname === "/journal/notes" || pathname.startsWith("/journal/notes/")) return null;

  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next)}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="速记便笺"
          title="速记便笺"
          className={cn(
            "fixed left-4 bottom-5 z-30 size-11 rounded-full border border-border/70 bg-card/85 shadow-md backdrop-blur-md sm:left-6",
            "transition-transform duration-[var(--motion-quick)] ease-[var(--ease-maple)] hover:-translate-y-0.5",
          )}
        >
          <StickyNoteIcon className="size-5 text-primary" aria-hidden />
          {todayCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[0.6rem] font-semibold text-primary-foreground">
              {todayCount > 99 ? "99+" : todayCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        side="top"
        sideOffset={12}
        className="w-[min(21.5rem,calc(100vw-2.5rem))] origin-bottom-left p-3.5"
        onOpenAutoFocus={(event) => {
          // 焦点直接进输入框，省一次 Tab；不 prevent 默认会被 Radix 抓到关闭按钮
          event.preventDefault();
          document.getElementById("note-quick-input")?.focus();
        }}
      >
        <p className="text-xs font-medium text-muted-foreground">速记一下</p>
        <textarea
          id="note-quick-input"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void save();
            }
          }}
          rows={3}
          maxLength={MAX_NOTE_CONTENT_LENGTH}
          placeholder="念头稍纵即逝……"
          className="mt-2 w-full resize-none rounded-md border border-input/60 bg-background/60 p-2 text-sm leading-6 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
        <div className="mt-1 flex items-center gap-1.5">
          {NOTE_COLORS.map((option) => (
            <button
              key={option}
              type="button"
              title={NOTE_COLOR_LABELS[option]}
              aria-label={NOTE_COLOR_LABELS[option]}
              aria-pressed={color === option}
              onClick={() => setColor(option)}
              className={cn(
                "note-swatch size-4 rounded-full",
                color === option && "ring-2 ring-ring ring-offset-1 ring-offset-popover",
              )}
              data-note-color={option}
            />
          ))}
          <Button
            type="button"
            size="sm"
            disabled={!draft.trim() || saving}
            onClick={() => void save()}
            className="ml-auto gap-1.5"
          >
            {saving ? <LoaderIcon className="size-3.5 animate-spin" aria-hidden /> : null}
            记下
          </Button>
        </div>
        <p className="mt-1.5 text-[0.65rem] text-muted-foreground">
          Enter 即存 · Shift+Enter 换行 · 面板不关，可连着记
        </p>

        {recent !== null && recent.length > 0 && (
          <div className="mt-2.5 border-t border-border/60 pt-2.5">
            <p className="mb-1 text-[0.65rem] font-medium text-muted-foreground">最近记下</p>
            <ul className="flex flex-col gap-1.5">
              {recent.map((note) => (
                <li key={note.id} className="flex items-baseline gap-2 text-xs">
                  <span
                    className="note-swatch size-2.5 shrink-0 translate-y-0.5 rounded-full"
                    data-note-color={note.color}
                    aria-hidden
                  />
                  <span className="line-clamp-1 flex-1 text-foreground/85">{note.content}</span>
                  <span className="shrink-0 text-muted-foreground">{formatRelative(note.updatedAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <Link
          href="/journal/notes"
          className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          打开便笺墙
          <ArrowUpRightIcon className="size-3" aria-hidden />
        </Link>
      </PopoverContent>
    </Popover>
  );
}
