"use client";

import * as React from "react";
import { Undo2, Redo2, Bold, Code, Heading2, Italic, List, Quote, Link2, Table2, Strikethrough } from "lucide-react";
import { extractToc } from "@/lib/toc";
import type { FormatAction } from "./types";

const actions = [
  ["heading", "二级标题", Heading2, "## ", ""],
  ["bold", "加粗", Bold, "**", "**"],
  ["italic", "斜体", Italic, "*", "*"],
  ["strike", "删除线", Strikethrough, "~~", "~~"],
  ["code", "行内代码", Code, "`", "`"],
  ["quote", "引用", Quote, "> ", ""],
  ["list", "无序列表", List, "- ", ""],
  ["link", "插入链接", Link2, "[", "](https://)"],
  ["table", "插入表格", Table2, "\n\n| 标题一 | 标题二 |\n| --- | --- |\n| 内容 | 内容 |\n\n", ""],
] as const;

export function applySourceFormat(
  el: HTMLTextAreaElement, action: FormatAction, change: (value: string) => void,
) {
  const [, , , prefix, suffix] = actions.find(item => item[0] === action)!;
  const { selectionStart: start, selectionEnd: end, value } = el;
  const from = suffix || action === "table" ? start : value.slice(0, start).lastIndexOf("\n") + 1;
  change(value.slice(0, from) + prefix + value.slice(from, end) + suffix + value.slice(end));
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(start + prefix.length, end + prefix.length);
  });
}

export function WritingTools({ format, travel }: {
  format: (action: FormatAction) => void;
  travel: (redo: boolean) => void;
}) {
  return (
    <div role="group" aria-label="正文格式" className="flex items-center">
      {([["撤销", Undo2, false], ["重做", Redo2, true]] as const).map(([label, Icon, redo]) => (
        <button key={label} type="button" aria-label={label}
          title={redo ? "重做 (⌘/Ctrl+Shift+Z 或 Ctrl+Y)" : "撤销 (⌘/Ctrl+Z)"}
          className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          onMouseDown={event => event.preventDefault()} onClick={() => travel(redo)}>
          <Icon size={16} />
        </button>
      ))}
      <span className="mx-1 h-4 w-px bg-border" aria-hidden />
      {actions.map(item => {
        const [action, label, Icon] = item;
        return (
          <button key={action} type="button" aria-label={label} title={label}
            className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
            onMouseDown={e => e.preventDefault()} onClick={() => format(action)}>
            <Icon size={16} />
          </button>
        );
      })}
    </div>
  );
}

export function Outline({ content, source, preview }: {
  content: string;
  source: React.RefObject<HTMLTextAreaElement | null>;
  preview: boolean;
}) {
  const offsets: number[] = [];
  const items = extractToc(content, offsets);
  const base = items.reduce((min, item) => Math.min(min, item.depth), 6);
  function jump(index: number) {
    const el = source.current;
    if (el) {
      const at = offsets[index];
      el.focus();
      el.setSelectionRange(at, at);
      // 用同宽的只读镜像测量折行后的偏移，避免改动正文或撤销栈。
      const mirror = el.cloneNode(false) as HTMLTextAreaElement;
      mirror.style.cssText = "position:absolute;visibility:hidden;min-height:0;height:0;padding-bottom:0";
      mirror.style.width = el.clientWidth + "px";
      mirror.value = el.value.slice(0, at);
      el.after(mirror);
      el.scrollTop = Math.max(0, mirror.scrollHeight - 40);
      mirror.remove();
      return;
    }
    const root = document.querySelector(preview ? ".editor-shell .md-preview" : ".editor-shell .ProseMirror");
    root?.querySelectorAll("h1,h2,h3,h4,h5,h6")[index]?.scrollIntoView({ block: "start" });
  }
  return (
    <nav aria-label="文章大纲" className="min-h-0 overflow-y-auto py-5">
      <h2 className="mb-3 px-3 text-sm font-semibold">文章大纲</h2>
      {!items.length && <p className="px-3 text-xs leading-6 text-muted-foreground">添加章节标题后会显示在这里。</p>}
      {items.map((item, index) => (
        <button type="button" key={item.id} onClick={() => jump(index)}
          style={{ paddingInlineStart: 12 + (item.depth - base) * 12 }}
          className="block w-full rounded-lg py-2 pe-2 text-left text-[0.83rem] wrap-anywhere text-muted-foreground hover:bg-muted hover:text-primary focus:text-primary">
          {item.text}
        </button>
      ))}
    </nav>
  );
}
