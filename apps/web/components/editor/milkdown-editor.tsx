"use client";

/**
 * Milkdown 编辑器封装（真正的 ProseMirror 实例）。
 *
 * 只通过 @milkdown/react 的 MilkdownProvider + useEditor 挂载：
 * useEditor 内部会调用 editor.create() 并在卸载时 destroy()，我们负责返回
 * 一个「未创建」的 Editor 实例。
 *
 * 对外只暴露最小 API（getMarkdown / setMarkdown / insertImages / focus），
 * 通过 onReady 交给宿主；宿主不要在每次渲染时重建编辑器，回调统一走 ref。
 */
import * as React from "react";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import {
  Editor,
  defaultValueCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  rootCtx,
} from "@milkdown/kit/core";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import { cursor } from "@milkdown/kit/plugin/cursor";
import { history, undoCommand, redoCommand } from "@milkdown/kit/plugin/history";
import { listener, listenerCtx } from "@milkdown/kit/plugin/listener";
import { commonmark, codeBlockSchema, wrapInHeadingCommand, toggleStrongCommand,
  toggleEmphasisCommand, toggleInlineCodeCommand, wrapInBlockquoteCommand, wrapInBulletListCommand } from "@milkdown/kit/preset/commonmark";
import { gfm, insertTableCommand, toggleStrikethroughCommand } from "@milkdown/kit/preset/gfm";
import { textblockTypeInputRule } from "@milkdown/kit/prose/inputrules";
import { callCommand, $inputRule, getMarkdown, insert, replaceAll } from "@milkdown/kit/utils";
import { Decoration } from "@milkdown/kit/prose/view";
import { upload, uploadConfig, type UploadOptions } from "@milkdown/plugin-upload";
import { toast } from "sonner";

import { toErrorMessage } from "@/lib/api/client";
import { imageSrc, uploadImages } from "@/lib/api/editor";

import type { EditorApi } from "./types";

import "@milkdown/kit/prose/view/style/prosemirror.css";
import "@milkdown/kit/prose/gapcursor/style/gapcursor.css";
import "@milkdown/kit/prose/tables/style/tables.css";

export type MilkdownEditorApi = EditorApi;

/**
 * 代码块输入规则：语言名大小写不敏感。
 *
 * commonmark preset 自带的规则只认小写（/^```(?<language>[a-z]*)?[\s\n]$/），
 * 写 ```Python 根本不会生成代码块——围栏会变成正文里的普通文本，标注直接丢失。
 * 这里补一条宽松规则，并把语言名统一小写（shiki 的语言表与别名表只有小写），
 * 与渲染侧的 rehypeNormalizeCodeLang 保持同一套口径。
 *
 * 规则注册在 commonmark 之后：小写语言名仍由 preset 的规则接管，
 * 只有 preset 匹配不上的大写 / 混合大小写才会落到这里。
 */
const codeBlockInputRule = $inputRule((ctx) =>
  textblockTypeInputRule(
    /^```(?<language>[A-Za-z0-9+#._-]+)[\s\n]$/,
    codeBlockSchema.type(ctx),
    (match) => ({ language: (match.groups?.language ?? "").toLowerCase() }),
  ),
);

export type MilkdownEditorProps = {
  /** 首次创建时读取；后续替换请用 api.setMarkdown */
  initialMarkdown: string;
  /** 上传图片时归入的空间（GET /images 的筛选依据） */
  spaceId?: string;
  ariaLabel?: string;
  onChange?: (markdown: string) => void;
  onReady?: (api: EditorApi) => void;
  /** 上传中的全局指示（工具栏按钮可据此 disabled） */
  onUploadingChange?: (uploading: boolean) => void;
};

function escapeMarkdownAlt(name: string): string {
  return name.replace(/([\\[\]])/g, "\\$1");
}

function MilkdownSurface(props: MilkdownEditorProps) {
  const propsRef = React.useRef(props);
  propsRef.current = props;

  const uploadingCountRef = React.useRef(0);
  const [dragging, setDragging] = React.useState(false);
  /** 空稿占位：正文为空且未聚焦时叠一行浅色提示，聚焦或输入后消失 */
  const [empty, setEmpty] = React.useState(() => props.initialMarkdown.trim().length === 0);
  const [focused, setFocused] = React.useState(false);

  const setUploading = React.useCallback((delta: number) => {
    uploadingCountRef.current = Math.max(0, uploadingCountRef.current + delta);
    propsRef.current.onUploadingChange?.(uploadingCountRef.current > 0);
  }, []);

  const getEditor = React.useCallback((root: HTMLElement) => {
    /** 插件 uploader：粘贴 / 拖拽文件时调用，返回节点数组交给 ProseMirror 替换占位 */
    const uploader: UploadOptions["uploader"] = async (fileList, schema) => {
      const files = Array.from(fileList).filter((file) => file.type.startsWith("image/"));
      if (files.length === 0) {
        toast.error("只能上传图片文件（png / jpg / webp / gif / avif）");
        return [schema.text("（未插入：不是图片文件）")];
      }

      const imageType = schema.nodes.image;
      if (!imageType) {
        toast.error("当前编辑器不支持图片节点");
        return [schema.text("（当前编辑器不支持图片节点）")];
      }

      setUploading(1);
      try {
        const images = await uploadImages(files, propsRef.current.spaceId);
        if (images.length === 0) throw new Error("服务端没有返回图片信息");

        const nodes = images
          .map((image) =>
            imageType.createAndFill({
              src: imageSrc(image.id),
              alt: image.originalName,
            }),
          )
          .filter((node): node is NonNullable<typeof node> => Boolean(node));

        if (nodes.length === 0) throw new Error("图片节点创建失败");
        toast.success(`已上传 ${nodes.length} 张图片`);
        return nodes;
      } catch (error) {
        toast.error(`图片上传失败：${toErrorMessage(error, "请稍后重试")}`);
        // 失败时保留一行可见占位（插件会同时移除「上传中」装饰）
        return [
          schema.text(`（图片上传失败：${files.map((file) => file.name).join("、")}）`),
        ];
      } finally {
        setUploading(-1);
      }
    };

    return Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, propsRef.current.initialMarkdown);

        ctx.update(editorViewOptionsCtx, (prev) => ({
          ...prev,
          attributes: {
            ...prev.attributes,
            "aria-label": propsRef.current.ariaLabel ?? "Markdown 正文编辑器",
            "aria-multiline": "true",
            spellcheck: "true",
          },
        }));

        // markdownUpdated 自带 200ms 防抖，且只在文档变化时触发
        ctx.get(listenerCtx).markdownUpdated((_ctx, markdown, prevMarkdown) => {
          if (markdown === prevMarkdown) return;
          setEmpty(markdown.trim().length === 0);
          propsRef.current.onChange?.(markdown);
        });

        // 初始文档若为空（新建页），先给出占位提示
        setEmpty((propsRef.current.initialMarkdown ?? "").trim().length === 0);

        ctx.set(uploadConfig.key, {
          uploader,
          enableHtmlFileUploader: false,
          uploadWidgetFactory: (pos, spec) => {
            const dom = document.createElement("span");
            dom.className = "md-upload-widget";
            dom.textContent = "图片上传中…";
            dom.setAttribute("role", "status");
            dom.setAttribute("aria-live", "polite");
            return Decoration.widget(pos, dom, spec);
          },
        });
      })
      .use(commonmark)
      .use(codeBlockInputRule)
      .use(gfm)
      .use(history)
      .use(listener)
      .use(cursor)
      .use(clipboard)
      .use(upload);
  }, [setUploading]);

  const { loading, get } = useEditor(getEditor, []);
  const readyRef = React.useRef(false);

  React.useEffect(() => {
    if (loading || readyRef.current) return;

    const api: EditorApi = {
      format: (action) => {
        if (action === "link") {
          const url = window.prompt("输入链接地址", "https://")?.trim();
          if (!url) return;
          if (!/^https?:\/\/[^\s/]+/i.test(url)) {
            toast.error("请输入完整的 http 或 https 链接");
            return;
          }
          const markdown = get()?.action(ctx => {
            const { state } = ctx.get(editorViewCtx);
            const { from, to } = state.selection;
            return state.doc.textBetween(from, to, " ") || url;
          }) ?? url;
          const text = markdown.replace(/[\\[\]]/g, "\\$&");
          get()?.action(insert(`[${text}](<${url.replaceAll(">", "%3E")}>)`));
          api.focus();
          return;
        }
        const commands = {
          table: callCommand(insertTableCommand.key, { row: 3, col: 2 }),
          strike: callCommand(toggleStrikethroughCommand.key),
          heading: callCommand(wrapInHeadingCommand.key, 2),
          bold: callCommand(toggleStrongCommand.key),
          italic: callCommand(toggleEmphasisCommand.key),
          code: callCommand(toggleInlineCodeCommand.key),
          quote: callCommand(wrapInBlockquoteCommand.key),
          list: callCommand(wrapInBulletListCommand.key),
        };
        get()?.action(commands[action]);
        api.focus();
      },
      getMarkdown: () => get()?.action(getMarkdown()) ?? "",
      history: (redo) => {
        get()?.action(callCommand(redo ? redoCommand.key : undoCommand.key));
        api.focus();
      },
      setMarkdown: (markdown, resetHistory = false) => {
        const editor = get();
        if (!editor) return;
        setEmpty(markdown.trim().length === 0);
        editor.action((ctx) => {
          if (!resetHistory && getMarkdown()(ctx) === markdown) return;
          // 仅冲突重载时清空历史，普通源码切回作为一个可撤销操作。
          replaceAll(markdown, resetHistory)(ctx);
        });
      },
      insertImages: async (files) => {
        const list = files.filter((file) => file.type.startsWith("image/"));
        if (list.length === 0) {
          toast.error("只能上传图片文件（png / jpg / webp / gif / avif）");
          return 0;
        }

        setUploading(1);
        try {
          const images = await uploadImages(list, propsRef.current.spaceId);
          if (images.length === 0) throw new Error("服务端没有返回图片信息");

          const markdown = images
            .map(
              (image) =>
                `![${escapeMarkdownAlt(image.originalName)}](${imageSrc(image.id)})`,
            )
            .join("\n\n");

          get()?.action(insert(markdown));
          toast.success(`已插入 ${images.length} 张图片`);
          return images.length;
        } catch (error) {
          toast.error(`图片上传失败：${toErrorMessage(error, "请稍后重试")}`);
          get()?.action(
            insert(`（图片上传失败：${list.map((file) => file.name).join("、")}）`),
          );
          return 0;
        } finally {
          setUploading(-1);
        }
      },
      focus: () => {
        get()?.action((ctx) => {
          ctx.get(editorViewCtx).focus();
        });
      },
    };

    readyRef.current = true;
    propsRef.current.onReady?.(api);
  }, [get, loading, setUploading]);

  const hasFiles = (event: React.DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files");

  return (
    <div
      className="md-editor prose prose-maple"
      data-dragging={dragging ? "true" : undefined}
      onDragEnter={(event) => {
        if (!hasFiles(event)) return;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        // 阻止浏览器把图片直接打开成新页面
        event.preventDefault();
      }}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setDragging(false);
      }}
      onDrop={() => setDragging(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onClick={(event) => {
        // 点击正文下方的留白时聚焦编辑器
        if (event.target === event.currentTarget) {
          get()?.action((ctx) => {
            ctx.get(editorViewCtx).focus();
          });
        }
      }}
    >
      <Milkdown />
      {empty && !focused && !loading && (
        <p className="md-editor-placeholder" aria-hidden="true">
          开始写作…
        </p>
      )}
      {loading && (
        <p className="px-1 pb-6 text-sm text-muted-foreground" role="status">
          编辑器加载中…
        </p>
      )}
    </div>
  );
}

export function MilkdownEditor(props: MilkdownEditorProps) {
  return (
    <MilkdownProvider>
      <MilkdownSurface {...props} />
    </MilkdownProvider>
  );
}
