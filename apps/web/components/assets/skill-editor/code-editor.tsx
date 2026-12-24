"use client";

import * as React from "react";
import { Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * 轻量代码编辑器：等宽 Textarea + 行号列 + 全局 Cmd/Ctrl+S 保存。
 *
 * - 行号列绝对定位在左侧，行高与 Textarea 严格一致（text-xs + leading-5），
 *   纵向滚动时用 translateY 同步；Textarea wrap="off" 禁软换行保证对齐稳定；
 * - 保存走全局 keydown（textarea 未聚焦时 ⌘S 同样生效），是否可保存、
 *   保存请求本身由父级决定，这里只负责触发与状态展示；
 * - 变更说明输入框仅在编辑主内容时出现（附属文件保存不带 changeNote）。
 */

type CodeEditorProps = {
  /** 当前文件路径（工具栏展示 + aria 标签） */
  fileName: string;
  value: string;
  onChange: (value: string) => void;
  /** 保存动作（父级实现：无修改时静默忽略） */
  onSave: () => void;
  /** 保存请求进行中：禁用保存按钮并让 Textarea 只读，防止 reload 覆盖输入 */
  saving?: boolean;
  /** 是否有未保存修改 */
  dirty?: boolean;
  /** 变更说明（受控）；仅在编辑主内容时由父级传入 */
  changeNote?: string;
  onChangeChangeNote?: (value: string) => void;
};

export function CodeEditor({
  fileName,
  value,
  onChange,
  onSave,
  saving = false,
  dirty = false,
  changeNote,
  onChangeChangeNote,
}: CodeEditorProps) {
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const gutterInnerRef = React.useRef<HTMLDivElement>(null);
  const onSaveRef = React.useRef(onSave);

  // ref 里永远放最新的 onSave，全局监听只绑一次也能拿到新鲜闭包
  React.useEffect(() => {
    onSaveRef.current = onSave;
  });

  const lineCount = React.useMemo(() => value.split("\n").length, [value]);
  const lineNumbers = React.useMemo(
    () => Array.from({ length: lineCount }, (_, index) => index + 1),
    [lineCount],
  );

  /** 行号列跟随 Textarea 纵向滚动 */
  function handleScroll() {
    const textarea = textareaRef.current;
    const inner = gutterInnerRef.current;
    if (!textarea || !inner) return;
    inner.style.transform = `translateY(${-textarea.scrollTop}px)`;
  }

  // 全局 ⌘S / Ctrl+S：preventDefault 掉浏览器「保存页面」
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        onSaveRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border/70 bg-card/40">
      {/* 工具栏：文件名 + 脏标记 + 变更说明 + 保存 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 bg-muted/20 px-3 py-2">
        <span className="truncate font-mono text-xs text-muted-foreground">{fileName}</span>
        {dirty ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[0.65rem] font-medium text-amber-700 dark:text-amber-400">
            <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
            未保存
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          {onChangeChangeNote ? (
            <Input
              value={changeNote ?? ""}
              onChange={(event) => onChangeChangeNote(event.target.value)}
              placeholder="变更说明（可选）"
              maxLength={500}
              aria-label="变更说明"
              className="h-8 w-40 text-xs sm:w-52"
            />
          ) : null}
          <Button
            type="button"
            size="sm"
            className="rounded-full"
            disabled={saving || !dirty}
            onClick={onSave}
          >
            {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            {saving ? "保存中…" : "保存"}
            <kbd className="ml-1 hidden rounded border border-border/60 bg-background/60 px-1 font-mono text-[0.6rem] font-normal text-muted-foreground sm:inline">
              ⌘S
            </kbd>
          </Button>
        </div>
      </div>

      {/* 编辑区：行号列 + Textarea */}
      <div className="relative min-h-0 flex-1">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-11 overflow-hidden border-r border-border/50 bg-muted/25"
        >
          <div ref={gutterInnerRef} className="py-3 will-change-transform">
            <pre className="pr-2 text-right font-mono text-xs leading-5 text-muted-foreground/50 tabular-nums">
              {lineNumbers.join("\n")}
            </pre>
          </div>
        </div>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onScroll={handleScroll}
          readOnly={saving}
          spellCheck={false}
          wrap="off"
          aria-label={`编辑 ${fileName}`}
          className={cn(
            "h-full w-full resize-none overflow-auto bg-transparent py-3 pr-4 pl-14",
            "font-mono text-xs leading-5 outline-none placeholder:text-muted-foreground/60",
          )}
        />
      </div>
    </div>
  );
}
