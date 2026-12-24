"use client";

import * as React from "react";
import { Loader2Icon, WrapTextIcon } from "lucide-react";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * 轻量代码编辑器：等宽 Textarea + 行号列 + shiki 高亮叠加层 + 全局 Cmd/Ctrl+S 保存。
 *
 * - 高亮走「透明 Textarea 叠在 <pre> 上」：两层字体 / 字号 / 行高 / padding /
 *   tab-size 完全一致，Textarea 文字透明只留光标，<pre> 按 scrollTop /
 *   scrollLeft 反向平移对齐；IME 组合输入期间隐藏叠加层并恢复文字颜色，
 *   避免拼音组合串不可见；
 * - 语言只按文件名后缀确定性推断（SKILL.md → markdown、build.sh → bash…），
 *   未知后缀不做识别、显示纯文本，与阅读页「不自动检测语言」口径一致；
 * - shiki 用细粒度包按需动态加载（core + JS 正则引擎 + 仅用到的 lang/theme），
 *   不加载 oniguruma wasm；只取 codeToTokens 后用 React span 渲染（不用
 *   dangerouslySetInnerHTML），双主题落到 --shiki-light / --shiki-dark 变量，
 *   颜色由 globals.css 的 .skill-code-highlight 规则按 .dark 切换；
 * - 行号列绝对定位在左侧，纵向滚动时用 translateY 与高亮层同步；
 * - 自动换行开关（本地偏好持久化）：关闭时 Textarea wrap="off" 横向滚动；
 *   开启时 wrap="soft" 软换行，行块切 white-space: pre-wrap，叠加层容器宽度
 *   锁定为 Textarea 的 clientWidth（已扣纵向滚动条）保证两层折行点一致；
 * - 换行模式保留原始（物理）行号：逐物理行读取高亮层行块的 offsetTop 绝对
 *   定位行号，折行后的物理行行号仍落在该物理行首行位置；无高亮（未知语言 /
 *   超大文本）时用纯文本行块兜底测量，行数超过阈值则隐藏行号列；
 * - 保存走全局 keydown（textarea 未聚焦时 ⌘S 同样生效），是否可保存、
 *   保存请求本身由父级决定，这里只负责触发与状态展示；
 * - 变更说明输入框仅在编辑主内容时出现（附属文件保存不带 changeNote）。
 */

type Highlighter = Awaited<ReturnType<typeof createHighlighterCore>>;

let highlighterPromise: Promise<Highlighter> | null = null;
let loadedHighlighter: Highlighter | null = null;

/** 懒加载 shiki：首次用到高亮时才拉取 core + 语言/主题分包 */
function loadHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [import("shiki/themes/github-light.mjs"), import("shiki/themes/github-dark.mjs")],
      langs: [
        import("shiki/langs/markdown.mjs"),
        import("shiki/langs/shellscript.mjs"),
        import("shiki/langs/json.mjs"),
        import("shiki/langs/yaml.mjs"),
        import("shiki/langs/typescript.mjs"),
        import("shiki/langs/tsx.mjs"),
        import("shiki/langs/javascript.mjs"),
        import("shiki/langs/jsx.mjs"),
        import("shiki/langs/python.mjs"),
        import("shiki/langs/css.mjs"),
        import("shiki/langs/html.mjs"),
        import("shiki/langs/sql.mjs"),
        import("shiki/langs/toml.mjs"),
        import("shiki/langs/docker.mjs"),
      ],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    })
      .then((highlighter) => {
        loadedHighlighter = highlighter;
        return highlighter;
      })
      .catch((error) => {
        // 加载失败不缓存，下次编辑还能重试
        highlighterPromise = null;
        throw error;
      });
  }
  return highlighterPromise;
}

/** 与 file-tree 的 MAIN_FILE 同值，组件内避免跨文件耦合 */
const MAIN_FILE_NAME = "SKILL.md";
/** 超过该长度放弃高亮（防止超大文本卡输入） */
const MAX_HIGHLIGHT_CHARS = 80_000;
/** 换行模式逐行测量行号的行数上限，超过就隐藏行号列避开大文件测量开销 */
const MAX_WRAP_GUTTER_LINES = 3000;
/** 大文本未命中缓存时延后计算，避免逐键全量分词 */
const LARGE_CONTENT_CHARS = 20_000;

/** 扩展名 → shiki 语言（只按文件名后缀确定性推断，不做内容识别） */
const EXTENSION_LANGUAGE: Record<string, string> = {
  md: "markdown",
  markdown: "markdown",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  json: "json",
  yml: "yaml",
  yaml: "yaml",
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  py: "python",
  css: "css",
  html: "html",
  htm: "html",
  sql: "sql",
  toml: "toml",
};

function inferLanguage(fileName: string): string | null {
  const base = fileName.split("/").pop() ?? "";
  if (base === MAIN_FILE_NAME || base.toLowerCase().endsWith(".md")) return "markdown";
  if (base === "Dockerfile" || base.startsWith("Dockerfile.")) return "docker";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return null;
  return EXTENSION_LANGUAGE[base.slice(dot + 1).toLowerCase()] ?? null;
}

/** 自动换行偏好（localStorage，跨会话记住） */
const WRAP_PREF_KEY = "mosaic:code-editor-wrap";

function readWrapPref(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(WRAP_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

/** 布局阶段同步测量，避免行号在首帧闪一下（SSR 阶段退回 useEffect） */
const useIsoLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

/** codeToTokens 产出的单个 token：content + 双主题 CSS 变量（--shiki-light / --shiki-dark） */
type HighlightToken = { content: string; htmlStyle?: Record<string, string> };
type HighlightLine = HighlightToken[];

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
  const layerRef = React.useRef<HTMLDivElement>(null);
  const gutterInnerRef = React.useRef<HTMLDivElement>(null);
  const highlightRef = React.useRef<HTMLPreElement>(null);
  const onSaveRef = React.useRef(onSave);

  const language = React.useMemo(() => inferLanguage(fileName), [fileName]);
  const [highlight, setHighlight] = React.useState<{
    lines: HighlightLine[];
    lang: string;
  } | null>(null);
  const [composing, setComposing] = React.useState(false);
  const [wrap, setWrap] = React.useState(false);
  const [hydrated, setHydrated] = React.useState(false);
  /** 换行模式下每个物理行行号的 top（px，实测 offsetTop）；非换行模式为 null */
  const [gutterTops, setGutterTops] = React.useState<number[] | null>(null);

  // ref 里永远放最新的 onSave，全局监听只绑一次也能拿到新鲜闭包
  React.useEffect(() => {
    onSaveRef.current = onSave;
  });

  // 首帧先用默认值渲染，水合后再读本地偏好，避免 SSR/CSR 不一致
  React.useEffect(() => {
    setWrap(readWrapPref());
    setHydrated(true);
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(WRAP_PREF_KEY, wrap ? "1" : "0");
    } catch {
      /* 隐私模式禁用存储时忽略，不影响本次使用 */
    }
  }, [wrap, hydrated]);

  const lineCount = React.useMemo(() => value.split("\n").length, [value]);
  const lineNumbers = React.useMemo(
    () => Array.from({ length: lineCount }, (_, index) => index + 1),
    [lineCount],
  );
  /** 换行模式且行数在阈值内：行号逐行实测定位 */
  const wrapGutter = wrap && lineCount <= MAX_WRAP_GUTTER_LINES;

  /**
   * 高亮层行数据：语言匹配时用 token 行；换行模式下即便无高亮（未知语言 / 超大
   * 文本）也渲染纯文本行块，为行号测量提供与 Textarea 一致的折行布局
   */
  const lines = React.useMemo<HighlightLine[]>(() => {
    if (highlight && highlight.lang === language) return highlight.lines;
    if (!wrap || lineCount > MAX_WRAP_GUTTER_LINES) return [];
    return value.split("\n").map((text) => [{ content: text }]);
  }, [highlight, language, wrap, value, lineCount]);

  /** 高亮：命中已加载 highlighter 时同步算（无输入延迟），否则懒加载后补算 */
  React.useEffect(() => {
    if (!language || value.length > MAX_HIGHLIGHT_CHARS) {
      setHighlight(null);
      return;
    }

    let cancelled = false;
    const render = (highlighter: Highlighter) => {
      if (cancelled) return;
      try {
        const { tokens } = highlighter.codeToTokens(value, {
          lang: language,
          themes: { light: "github-light", dark: "github-dark" },
          defaultColor: false,
        });
        setHighlight({ lines: tokens, lang: language });
      } catch {
        // 个别语言分包异常时退回纯文本，不影响编辑
        setHighlight(null);
      }
    };

    if (loadedHighlighter) {
      render(loadedHighlighter);
      return;
    }

    const timer = window.setTimeout(
      () => {
        loadHighlighter()
          .then(render)
          .catch(() => {
            if (!cancelled) setHighlight(null);
          });
      },
      value.length > LARGE_CONTENT_CHARS ? 150 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, language]);

  /** 叠加层只在语言匹配且非 IME 组合输入时显示，否则 Textarea 恢复正常文字颜色 */
  const highlighted = Boolean(highlight && highlight.lang === language && !composing);

  /** 行号列 / 高亮层跟随 Textarea 滚动（换行模式下 scrollLeft 恒为 0，平移退化为纵向） */
  function syncScroll() {
    const textarea = textareaRef.current;
    const gutter = gutterInnerRef.current;
    const pre = highlightRef.current;
    if (!textarea) return;
    if (gutter) gutter.style.transform = `translateY(${-textarea.scrollTop}px)`;
    if (pre) pre.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
  }

  /** 叠加层容器宽度对齐 Textarea 的 clientWidth（已扣纵向滚动条），保证换行模式下折行点一致 */
  function syncMetrics() {
    const textarea = textareaRef.current;
    const layer = layerRef.current;
    if (!textarea || !layer) return;
    const width = `${textarea.clientWidth}px`;
    if (layer.style.width !== width) layer.style.width = width;
    syncScroll();
  }

  /**
   * 换行模式行号定位：读取每个物理行块（已含折行后的实际高度）的 offsetTop，
   * 行号就能跟着物理行首行落位；非换行 / 超阈值时清空，回退等距行号
   */
  function measureGutter() {
    const pre = highlightRef.current;
    if (!wrap || !pre) {
      setGutterTops(null);
      return;
    }
    const blocks = pre.querySelectorAll<HTMLElement>("[data-line-block]");
    if (blocks.length === 0 || blocks.length > MAX_WRAP_GUTTER_LINES) {
      setGutterTops(null);
      return;
    }
    const tops: number[] = [];
    for (let index = 0; index < blocks.length; index += 1) {
      tops.push(blocks[index].offsetTop);
    }
    setGutterTops((prev) =>
      prev && prev.length === tops.length && prev.every((top, index) => top === tops[index])
        ? prev
        : tops,
    );
  }

  // 容器尺寸变化、纵向滚动条出现 / 消失都会改变 clientWidth（ResizeObserver 观察 content-box 能感知）；
  // 高亮层高度变化（字体加载、换行重排）也会移动物理行位置，一并观察后重同步宽度并重测行号
  useIsoLayoutEffect(() => {
    const textarea = textareaRef.current;
    const pre = highlightRef.current;
    if (!textarea) return;
    const resync = () => {
      syncMetrics();
      measureGutter();
    };
    resync();
    const observer = new ResizeObserver(resync);
    observer.observe(textarea);
    if (pre) observer.observe(pre);
    // 等宽字体加载完成后字形宽度变化会改变折行点，补测一次
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) resync();
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [wrap]);

  // 高亮内容、换行模式或叠加层显隐变化后，重新对齐宽度、滚动位置与行号
  useIsoLayoutEffect(() => {
    syncMetrics();
    measureGutter();
  }, [highlight, value, wrap, highlighted]);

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
          <button
            type="button"
            onClick={() => setWrap((prev) => !prev)}
            aria-pressed={wrap}
            title={wrap ? "关闭自动换行" : "开启自动换行"}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none",
              wrap
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <WrapTextIcon className="size-3.5" aria-hidden />
            自动换行
          </button>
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

      {/* 编辑区：高亮叠加层 + 行号列 + Textarea */}
      <div className="relative min-h-0 flex-1">
        {/* 行号列：非换行模式等距渲染；换行模式按实测 offsetTop 逐行绝对定位，行号跟随物理行首行 */}
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 z-10 w-11 overflow-hidden border-r border-border/50 bg-muted/25",
            wrap && !wrapGutter && "hidden",
          )}
        >
          <div
            ref={gutterInnerRef}
            className={cn("will-change-transform", wrap ? "relative" : "py-3")}
          >
            {wrap ? (
              (gutterTops ?? []).map((top, index) => (
                <span
                  key={index}
                  className="absolute right-2 font-mono text-xs leading-5 text-muted-foreground/50 tabular-nums"
                  style={{ top }}
                >
                  {index + 1}
                </span>
              ))
            ) : (
              <pre className="pr-2 text-right font-mono text-xs leading-5 text-muted-foreground/50 tabular-nums">
                {lineNumbers.join("\n")}
              </pre>
            )}
          </div>
        </div>
        {/* 高亮叠加层：与 Textarea 同字号/行高/内边距/宽度，滚动由 syncScroll 平移对齐 */}
        <div
          ref={layerRef}
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 z-0 overflow-hidden",
            !highlighted && "invisible",
          )}
        >
          <pre
            ref={highlightRef}
            className={cn(
              "skill-code-highlight py-3 pr-4 pl-14 font-mono text-xs leading-5 text-foreground [tab-size:2] will-change-transform",
              wrap ? "w-full" : "w-max min-w-full",
            )}
          >
            <code>
              {lines.map((line, lineIndex) => (
                <span
                  key={lineIndex}
                  data-line-block=""
                  className={cn(
                    "block",
                    wrap ? "min-h-5 break-words whitespace-pre-wrap" : "h-5 whitespace-pre",
                  )}
                >
                  {line.map((token, tokenIndex) => (
                    <span
                      key={tokenIndex}
                      style={token.htmlStyle as React.CSSProperties | undefined}
                    >
                      {token.content}
                    </span>
                  ))}
                </span>
              ))}
            </code>
          </pre>
        </div>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onScroll={syncScroll}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          readOnly={saving}
          spellCheck={false}
          wrap={wrap ? "soft" : "off"}
          aria-label={`编辑 ${fileName}`}
          className={cn(
            "relative z-[1] h-full w-full resize-none overflow-auto bg-transparent py-3 pr-4 pl-14",
            "font-mono text-xs leading-5 outline-none placeholder:text-muted-foreground/60 [tab-size:2]",
            highlighted
              ? "text-transparent caret-foreground selection:bg-primary/30"
              : "text-foreground",
          )}
        />
      </div>
    </div>
  );
}
