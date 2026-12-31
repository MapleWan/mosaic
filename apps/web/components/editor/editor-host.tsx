"use client";

/**
 * 写作页宿主：负责三件事
 * 1. 挂载编辑器（next/dynamic + ssr:false）并做 markdown ↔ 外部 state 的单向同步；
 * 2. 自动保存编排（1.5s 防抖，且只覆盖正文）；
 * 3. 元信息面板、发布 / 可见性 / 删除、冲突处理与离开保护。
 *
 * 自动保存范围（重要口径）：
 * - 只有正文 Markdown 会自动落库，1.5s 防抖后走 autosave 端点（带 updatedAt 乐观并发）；
 * - 标题、摘要、URL 别名、标签、系列、封面、可见性等元信息改动只把页面标成「未保存」，
 *   必须由用户显式点「保存 / 发布」才写库，避免打标签、调封面这类轻动作被静默提交；
 * - 因此 autosave 请求只带 contentMd，绝不夹带 title / summary。
 *
 * 状态真实性的关键约定：
 * - savedDraft 只记录「服务端已确认」的快照，请求期间的新输入不会被误标为已保存；
 * - 正文自动保存成功后只回写 savedDraft.contentMd：其余字段若仍是脏的，页面继续显示「未保存」；
 * - 任何写操作成功后都用响应的 updatedAt 更新乐观锁基准；
 * - 离开页面（客户端导航 / 后退 / 刷新）前必须先把待保存正文 flush 出去：
 *   App Router 的客户端导航不触发 beforeunload，只靠 beforeunload 会静默丢稿；
 * - URL 别名（slug）不参与自动保存：留空时先本地按标题生成候选，
 *   纯中文标题本地无拼音能力，交给服务端（新建）或沿用当前别名（编辑）。
 */
import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeftIcon,
  CircleAlertIcon,
  CodeXmlIcon,
  Columns2, ListTree, Link2, Unlink2,
  EyeIcon,
  ImagePlusIcon,
  Loader2Icon,
  PanelRightIcon,
  PenLineIcon,
  RotateCcwIcon,
  SaveIcon,
  SendIcon,
} from "lucide-react";
import { toast } from "sonner";
import type {
  PersonalItem,
  PostDetailDto,
  SeriesDto,
  TagDto,
  UpdatePostInput,
  Visibility,
} from "@maple/shared";
import { LLM_PROVIDER_PRESETS, MAX_AI_METADATA_INPUT_CHARS, MAX_AI_SUMMARIZE_INPUT_CHARS } from "@maple/shared";
import { PendingReferences, ReferencePanel } from "@/components/knowledge/reference-panel";
import { asRef, linksUpdated } from "@/lib/api/personal-knowledge";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ApiClientError, apiPath, csrfHeadersSync, toErrorMessage } from "@/lib/api/client";
import {
  autosavePost,
  createPost,
  deletePost,
  extractFieldErrors,
  fetchPost,
  imageSrc,
  listSpaceSeries,
  listSpaceTags,
  movePostToSpace,
  readConflictUpdatedAt,
  setPostVisibility,
  updatePost,
} from "@/lib/api/editor";
import { listLlmModelConfigs } from "@/lib/api/llm-model-configs";
import { listImageGenModelConfigs } from "@/lib/api/image-gen-model-configs";
import { generatePostCover, summarizePost, suggestPostMetadata } from "@/lib/api/ai-writing";
import { formatDateTime } from "@/lib/format";
import { slugCandidateFromTitle } from "@/lib/slug";
import { cn } from "@/lib/utils";

import { FocusControls, useFocusMode } from "@/components/layout/focus-controls";
import { readingTime } from "@/lib/toc";
import "./editor.css";
import { useSourceHistory } from "./source-history";
import { SplitHandle, useSplitPane } from "./split-pane";
import type { FormatAction } from "./types";
import { applySourceFormat, Outline, WritingTools } from "./writing-tools";
import { MarkdownPreview } from "./markdown-preview";
import { MetaPanel } from "./meta-panel";
import type {
  AiCoverState,
  AiMetadataCandidate,
  AiMetadataState,
  AiSummaryState,
  EditorApi,
  EditorMeta,
  EditorMode,
  EditorPostSnapshot,
  EditorSpace,
  EditorStatus,
  FieldErrors,
  SaveDirtyKind,
  SaveState,
} from "./types";

const AUTOSAVE_DELAY = 1500;
/** 可重试失败的退避：2s → 4s → 8s → 16s → 32s，超过上限就停下来等用户点「重试保存」 */
const RETRY_BASE_DELAY = 2000;
const RETRY_MAX_ATTEMPTS = 5;
/** keepalive 规范上限 64KB：超限部分浏览器直接抛错，所以超限时只提示不发送 */
const KEEPALIVE_MAX_BYTES = 64 * 1024;

/** 停留确认的目标：站内链接 or 浏览器后退/前进 */
type LeaveIntent = { href: string; fromHistory: boolean };

const MilkdownEditor = dynamic(
  () => import("./milkdown-editor").then((mod) => mod.MilkdownEditor),
  {
    ssr: false,
    loading: () => <EditorSkeleton />,
  },
);

function EditorSkeleton() {
  return (
    <div className="space-y-3 py-6" role="status" aria-label="编辑器加载中">
      <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
      <div className="h-4 w-full animate-pulse rounded bg-muted" />
      <div className="h-4 w-5/6 animate-pulse rounded bg-muted" />
      <div className="h-24 w-full animate-pulse rounded-md bg-muted" />
      <p className="text-xs text-muted-foreground">编辑器加载中…</p>
    </div>
  );
}

/* --------------------------------- 模型 --------------------------------- */

type Draft = {
  title: string;
  slug: string;
  summary: string;
  contentMd: string;
  tagNames: string[];
  seriesId: string | null;
  seriesOrder: string;
  visibility: Visibility;
  coverImageId: string | null;
};

type ConflictInfo = { remoteUpdatedAt: string | null };

/** 正文区模式 */
type BodyMode = "rich" | "source" | "split" | "preview";

const BODY_MODES: { key: BodyMode; label: string; title: string; icon: typeof EyeIcon }[] = [
  { key: "rich", label: "编辑", title: "所见即所得编辑", icon: PenLineIcon },
  { key: "source", label: "源码", title: "直接编辑 Markdown 源码", icon: CodeXmlIcon },
  { key: "split", label: "双栏", title: "Markdown 源码和实时预览", icon: Columns2 },
  { key: "preview", label: "预览", title: "预览渲染效果", icon: EyeIcon },
];

function metaToDraft(meta: EditorMeta, contentMd: string): Draft {
  return {
    title: meta.title,
    slug: meta.slug,
    summary: meta.summary,
    contentMd,
    tagNames: meta.tagNames,
    seriesId: meta.seriesId,
    seriesOrder: meta.seriesOrder,
    visibility: meta.visibility,
    coverImageId: meta.cover?.id ?? null,
  };
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

/** 正文是否一致：自动保存只关心这一项 */
function sameContent(a: Draft, b: Draft): boolean {
  return a.contentMd === b.contentMd;
}

/**
 * 脏在哪：正文（会自动保存）还是设置（必须手动保存）。
 * 两者都脏时返回 both，提示语据此区分。
 */
function dirtyKindOf(a: Draft, b: Draft): SaveDirtyKind {
  const contentDirty = !sameContent(a, b);
  const settingsDirty =
    a.title !== b.title || a.summary !== b.summary || !sameStructure(a, b);
  if (contentDirty && settingsDirty) return "both";
  return contentDirty ? "content" : "settings";
}

function sameText(a: Draft, b: Draft): boolean {
  return a.title === b.title && a.summary === b.summary && a.contentMd === b.contentMd;
}

function sameStructure(a: Draft, b: Draft): boolean {
  return (
    a.slug.trim() === b.slug.trim() &&
    a.seriesId === b.seriesId &&
    a.seriesOrder.trim() === b.seriesOrder.trim() &&
    a.visibility === b.visibility &&
    a.coverImageId === b.coverImageId &&
    sameStringArray(a.tagNames, b.tagNames)
  );
}

/**
 * 重试策略：409 有自己的冲突流程；401/403/413/422 重试多少次也不会成功，
 * 网络中断 / 5xx / 限流才是值得退避重试的。
 */
function isRetryableError(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return true;
  if (error.code === "NETWORK_ERROR") return true;
  return error.status >= 500 || error.status === 408 || error.status === 429;
}

function sameDraft(a: Draft, b: Draft): boolean {
  return sameText(a, b) && sameStructure(a, b);
}

/** 粗略字数：去掉 Markdown 标记与空白后的字符数 */
function countChars(markdown: string): number {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~|]/g, " ");
  return text.replace(/\s+/g, "").length;
}

function parseSeriesOrder(raw: string): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return { value: null, error: "序号需要是非负整数" };
  }
  return { value: parsed };
}

/**
 * 显式提交时的 slug：输入优先；留空时按标题生成本地候选。
 * 纯中文 / emoji 标题在浏览器侧拿不到拼音（后端有 pinyin-pro），返回 undefined，
 * 由调用方决定交给服务端生成（新建）还是沿用当前别名（编辑）。
 */
function resolveSubmitSlug(draft: Draft): string | undefined {
  const raw = draft.slug.trim();
  if (raw) return raw;
  return slugCandidateFromTitle(draft.title) ?? undefined;
}

/* --------------------------------- 组件 --------------------------------- */

export type EditorHostProps = {
  mode: EditorMode;
  /** 当前所在空间 */
  space: EditorSpace;
  /** 自己的全部空间（含私密）：写作页可切换保存空间 */
  spaces: EditorSpace[];
  tags: TagDto[];
  series: SeriesDto[];
  /** edit 模式必传：服务端文章快照 */
  post?: EditorPostSnapshot;
};

export function EditorHost({ mode, space, spaces, tags, series, post }: EditorHostProps) {
  const router = useRouter();
  const pathname = usePathname();

  /** 当前生效的保存空间：新建时决定落到哪，编辑时随迁移切换 */
  const [activeSpace, setActiveSpace] = React.useState<EditorSpace>(space);
  /** 当前空间的标签 / 系列：切换保存空间后按需重拉 */
  const [spaceTags, setSpaceTags] = React.useState<TagDto[]>(tags);
  const [spaceSeries, setSpaceSeries] = React.useState<SeriesDto[]>(series);
  /** 待确认的迁移目标（非空时弹二次确认） */
  const [pendingSpace, setPendingSpace] = React.useState<EditorSpace | null>(null);

  const initialMeta = React.useMemo<EditorMeta>(
    () => ({
      title: post?.title ?? "",
      slug: post?.slug ?? "",
      summary: post?.summary ?? "",
      tagNames: post?.tagNames ?? [],
      seriesId: post?.seriesId ?? null,
      seriesOrder: post?.seriesOrder == null ? "" : String(post.seriesOrder),
      visibility: post?.visibility ?? "private",
      cover: post?.coverImageId
        ? { id: post.coverImageId, url: imageSrc(post.coverImageId) }
        : null,
    }),
    [post],
  );

  const [meta, setMeta] = React.useState<EditorMeta>(initialMeta);
  const [contentMd, setContentMd] = React.useState(post?.contentMd ?? "");
  const [status, setStatus] = React.useState<EditorStatus>(post?.status ?? "draft");
  const [publishedAt, setPublishedAt] = React.useState<string | null>(post?.publishedAt ?? null);
  const [updatedAt, setUpdatedAt] = React.useState<string | null>(post?.updatedAt ?? null);
  const [saveState, setSaveState] = React.useState<SaveState>({ phase: "idle" });
  const [slugDirty, setSlugDirty] = React.useState(false);
  const [conflict, setConflict] = React.useState<ConflictInfo | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [pending, setPending] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [bodyMode, setBodyMode] = React.useState<BodyMode>("rich");
  const preview = bodyMode === "preview";
  const focus = useFocusMode();
  const [outline, setOutline] = React.useState<boolean | null>(null);
  const [wide, setWide] = React.useState(false);
  const [desktop, setDesktop] = React.useState(false);
  const showOutline = desktop && !focus.focused && (outline ?? wide);
  const split = desktop && !focus.focused && bodyMode === "split";
  const source = bodyMode === "source" || bodyMode === "split";
  const sourceRef = React.useRef<HTMLTextAreaElement>(null);
  const previewRef = React.useRef<HTMLDivElement>(null);
  const deferredContent = React.useDeferredValue(contentMd);
  const panes = useSplitPane(split, sourceRef, previewRef, deferredContent);
  const sourceHistory = useSourceHistory(sourceRef, source, contentMd, handleContentChange);
  const minutes = React.useMemo(() => readingTime(deferredContent), [deferredContent]);
  React.useEffect(() => {
    const large = matchMedia("(min-width: 100rem)");
    const medium = matchMedia("(min-width: 64rem)");
    const sync = () => { setWide(large.matches); setDesktop(medium.matches); };
    sync();
    large.addEventListener("change", sync);
    medium.addEventListener("change", sync);
    return () => {
      large.removeEventListener("change", sync);
      medium.removeEventListener("change", sync);
    };
  }, []);
  /** syncEditorContent 在保存/flush 闭包里跑，模式判定必须走 ref 而不是渲染态 */
  const bodyModeRef = React.useRef(bodyMode);
  bodyModeRef.current = bodyMode;
  const [metaOpen, setMetaOpen] = React.useState(false);
  const [references, setReferences] = React.useState<PersonalItem[]>([]);
  React.useEffect(() => {
    if (Object.keys(fieldErrors).some(key => key !== "title" && key !== "contentMd")) setMetaOpen(true);
  }, [fieldErrors]);
  const [editorReady, setEditorReady] = React.useState(false);
  /** 待确认的离开目标：非空时悬阻断式确认弹窗 */
  const [leaveIntent, setLeaveIntent] = React.useState<LeaveIntent | null>(null);
  /** 关闭抽屉时保留 AI 建议和进行中的任务。 */
  const [aiSummary, setAiSummary] = React.useState<AiSummaryState>({ phase: "idle" });
  const [aiCover, setAiCover] = React.useState<AiCoverState>({ phase: "idle" });
  const [aiMetadata, setAiMetadata] = React.useState<AiMetadataState>({
    result: null,
    phase: "idle",
    origin: "slug",
  });
  /** 当前用户至少配了一个可用模型（内置供应商需 hasApiKey，自建可无 Key），否则不渲染 AI 按钮 */
  const [aiSummaryEnabled, setAiSummaryEnabled] = React.useState(false);
  /** 当前用户配了带 Key 的文生图模型才渲染「AI 生成封面」按钮 */
  const [aiCoverEnabled, setAiCoverEnabled] = React.useState(false);
  /** 并发护栏：上一次 invoke 没回时屏蔽后面点击，避免建议卡中间被改写 */
  const aiSummaryInFlightRef = React.useRef(false);
  /** AI 封面请求的并发护栏：生图有真实成本，重复点击就是重复扣费 */
  const aiCoverInFlightRef = React.useRef(false);
  /** AI 元信息请求的并发护栏，同上 */
  const aiMetadataInFlightRef = React.useRef(false);
  /** 上一版候选的 ref：异步回调里读 state 会拿到发起时的快照，用 ref 避免丢失 */
  const aiMetadataResultRef = React.useRef<AiMetadataCandidate | null>(null);

  const metaRef = React.useRef(initialMeta);
  const contentRef = React.useRef(post?.contentMd ?? "");
  const initialDraft = metaToDraft(initialMeta, post?.contentMd ?? "");
  const latestDraftRef = React.useRef<Draft>(initialDraft);
  const savedDraftRef = React.useRef<Draft>(initialDraft);
  const baseUpdatedAtRef = React.useRef(post?.updatedAt ?? "");
  const postIdRef = React.useRef<string | null>(post?.id ?? null);
  const postSlugRef = React.useRef(post?.slug ?? "");
  const statusRef = React.useRef<EditorStatus>(post?.status ?? "draft");
  const saveStateRef = React.useRef<SaveState>({ phase: "idle" });
  const conflictRef = React.useRef<ConflictInfo | null>(null);
  const inFlightRef = React.useRef(false);
  /** 表单落盘（手动保存 / 状态操作前的预写）并发护栏 */
  const persistInFlightRef = React.useRef(false);
  const timerRef = React.useRef<number | undefined>(undefined);
  /** 不可重试失败 / 重试达上限后的暂停开关：为 true 时不再自动排下一次保存 */
  const pausedRef = React.useRef(false);
  /** 连续可重试失败次数（指数退避用），成功后清零 */
  const retryAttemptRef = React.useRef(0);
  /** toast 去重：一轮失败提醒只弹一次，保存成功后重置 */
  const errorToastShownRef = React.useRef(false);
  /** 卸载 flush 只发一次（导航确认 + beforeunload + cleanup 可能连续触发） */
  const flushedRef = React.useRef(false);
  /** popstate 已确认离开：允许下一次 history.back 真正生效 */
  const allowPopRef = React.useRef(false);
  /** 当前编辑页路径：popstate 复位 URL 用（hook 更新跟不上 pushState） */
  const currentPathRef = React.useRef("");
  const editorApiRef = React.useRef<EditorApi | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  function updateSaveState(next: SaveState) {
    saveStateRef.current = next;
    setSaveState(next);
  }

  function updateConflict(next: ConflictInfo | null) {
    conflictRef.current = next;
    setConflict(next);
  }

  /** 建议卡状态机：phase 与内容一起写，避免 loading → ready 中间看到旧 candidate */
  function updateAiSummary(next: AiSummaryState) {
    setAiSummary(next);
  }

  /** AI 元信息建议卡状态机，与摘要建议卡同构 */
  function updateAiMetadata(next: AiMetadataState) {
    aiMetadataResultRef.current = next.result;
    setAiMetadata(next);
  }

  function markDirty() {
    if (conflictRef.current) return;
    if (saveStateRef.current.phase === "saving") return;
    // 编辑器回写的序列化结果常常和已保存快照一模一样（Milkdown 有 200ms 防抖，
    // 显式保存／发布后还会再推一次）。这种情况下不能显示「未保存」，
    // 否则页面永远停在脏状态，离开时还会弹一个没意义的确认框。
    if (sameDraft(latestDraftRef.current, savedDraftRef.current)) {
      const savedAt = saveStateRef.current.savedAt;
      updateSaveState(savedAt ? { phase: "saved", savedAt } : { phase: "idle" });
      return;
    }
    updateSaveState({ phase: "dirty", dirtyKind: dirtyKindOf(latestDraftRef.current, savedDraftRef.current) });
  }

  const runAutoSaveRef = React.useRef<() => Promise<void>>(async () => undefined);

  function scheduleFlush(delay = AUTOSAVE_DELAY) {
    if (!postIdRef.current) return;
    if (pausedRef.current) return;
    // 退避等待期间不排普通防抖定时器：否则持续输入会把退避窗口无限提前，变回“一失败就狂重试”
    if (delay === AUTOSAVE_DELAY && retryAttemptRef.current > 0) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void runAutoSaveRef.current();
    }, delay);
  }

  function markDirtyAndSchedule() {
    markDirty();
    scheduleFlush();
  }

  /**
   * 统一的保存失败处理。
   *
   * 三类失败：
   * - 409：服务端有更新，进入既有冲突流程（暂停自动保存，等用户选重新载入/覆盖）；
   * - 可重试（网络 / 5xx / 408 / 429）：指数退避 2s→4s→8s→16s→32s，最多 5 次；
   * - 不可重试（401/403/413/422 等）：暂停自动保存，等用户点「重试保存」。
   *
   * toast 只在「一轮失败的第一枪」弹一次，退避重试不再刷屏。
   */
  function handleSaveError(error: unknown) {
    window.clearTimeout(timerRef.current);

    if (error instanceof ApiClientError && error.status === 409) {
      updateConflict({ remoteUpdatedAt: readConflictUpdatedAt(error) });
      updateSaveState({ phase: "conflict" });
      pausedRef.current = true;
      if (!errorToastShownRef.current) {
        errorToastShownRef.current = true;
        toast.error("内容已在别处更新，请重新载入或覆盖");
      }
      return;
    }

    const fields = extractFieldErrors(error);
    if (Object.keys(fields).length > 0) setFieldErrors(fields);

    const message = toErrorMessage(error, "保存失败，请稍后重试");

    if (isRetryableError(error)) {
      const attempts = retryAttemptRef.current + 1;
      retryAttemptRef.current = attempts;
      if (attempts > RETRY_MAX_ATTEMPTS) {
        pausedRef.current = true;
        updateSaveState({
          phase: "error",
          message: `${message}（已自动重试 ${RETRY_MAX_ATTEMPTS} 次仍未成功，保存已暂停）`,
          retryable: true,
          attempts,
        });
      } else {
        const delay = RETRY_BASE_DELAY * 2 ** (attempts - 1);
        updateSaveState({
          phase: "error",
          message: `${message}（${Math.round(delay / 1000)} 秒后重试，第 ${attempts}/${RETRY_MAX_ATTEMPTS} 次）`,
          retryable: true,
          attempts,
        });
        scheduleFlush(delay);
      }
    } else {
      pausedRef.current = true;
      updateSaveState({
        phase: "error",
        message: `${message}（保存已暂停，点「重试保存」可继续）`,
        retryable: false,
      });
    }

    if (!errorToastShownRef.current) {
      errorToastShownRef.current = true;
      toast.error(message);
    }
  }

  /** 保存成功后：更新乐观锁基准 + 已保存快照，并解除重试/暂停状态 */
  function markSaved(savedAt: string, snapshot: Draft) {
    baseUpdatedAtRef.current = savedAt;
    savedDraftRef.current = snapshot;
    setUpdatedAt(savedAt);
    retryAttemptRef.current = 0;
    pausedRef.current = false;
    errorToastShownRef.current = false;
    if (sameDraft(latestDraftRef.current, snapshot)) {
      updateSaveState({ phase: "saved", savedAt });
    } else {
      updateSaveState({ phase: "dirty", dirtyKind: dirtyKindOf(latestDraftRef.current, snapshot) });
    }
  }

  /**
   * 正文自动保存成功后：只回写快照里的正文。
   *
   * 元信息（标题 / 摘要 / 别名 / 标签…）不在自动保存范围内，它们的服务端值仍是旧值，
   * 所以这里只替换 contentMd，其余字段保持「未保存」，页面继续提示用户手动保存。
   */
  function markContentSaved(savedAt: string, contentMd: string) {
    baseUpdatedAtRef.current = savedAt;
    savedDraftRef.current = { ...savedDraftRef.current, contentMd };
    setUpdatedAt(savedAt);
    retryAttemptRef.current = 0;
    pausedRef.current = false;
    errorToastShownRef.current = false;
    if (sameDraft(latestDraftRef.current, savedDraftRef.current)) {
      updateSaveState({ phase: "saved", savedAt });
    } else {
      updateSaveState({
        phase: "dirty",
        dirtyKind: dirtyKindOf(latestDraftRef.current, savedDraftRef.current),
      });
    }
  }

  function buildPayload(
    draft: Draft,
    orderValue: number | null,
    nextStatus?: EditorStatus,
  ): UpdatePostInput {
    const payload: UpdatePostInput = {
      title: draft.title.trim(),
      summary: draft.summary,
      contentMd: draft.contentMd,
      visibility: draft.visibility,
      tagNames: draft.tagNames,
      seriesId: draft.seriesId,
      seriesOrder: orderValue,
      coverImageId: draft.coverImageId,
    };
    // 留空时按标题生成本地候选；纯中文标题本地无法生成 → 新建交给服务端，编辑沿用当前别名
    const slug = resolveSubmitSlug(draft);
    if (slug) payload.slug = slug;
    if (nextStatus) payload.status = nextStatus;
    return payload;
  }

  function validateBeforeSave():
    | { ok: true; orderValue: number | null }
    | { ok: false } {
    const draft = latestDraftRef.current;
    const fields: FieldErrors = {};
    if (!draft.title.trim()) fields.title = "标题不能为空";

    const order = parseSeriesOrder(draft.seriesOrder);
    if (order.error) fields.seriesOrder = order.error;

    setFieldErrors(fields);
    if (Object.keys(fields).length > 0) {
      toast.error("请先修正表单里的错误");
      return { ok: false };
    }
    return { ok: true, orderValue: order.value };
  }

  /**
   * PATCH 前的乐观锁预检。
   *
   * autosave 在服务端是原子条件更新（带 updatedAt），但普通 PATCH 不接受版本参数，
   * 会无条件覆盖。所以结构字段提交前先取一次远端详情：版本不一致就进入既有冲突流程，
   * 让用户选择重新载入或覆盖，绝不静默覆盖别人的修改。
   * 注意这是「检查后写入」，仍有 TOCTOU 窗口，彻底解决需要后端支持条件 PATCH。
   *
   * @returns true=可以继续提交；false=已进入冲突流程
   */
  async function ensureVersionCurrent(): Promise<boolean> {
    const postId = postIdRef.current;
    const slug = postSlugRef.current;
    if (!postId || !slug) return true;

    try {
      const remote = await fetchPost(activeSpace.slug, slug);
      if (remote.id === postId && remote.updatedAt !== baseUpdatedAtRef.current) {
        updateConflict({ remoteUpdatedAt: remote.updatedAt });
        updateSaveState({ phase: "conflict" });
        pausedRef.current = true;
        if (!errorToastShownRef.current) {
          errorToastShownRef.current = true;
          toast.error("内容已在别处更新，请重新载入或覆盖");
        }
        return false;
      }
      return true;
    } catch (error) {
      // 文章已被别处删除 / 改名：同样走冲突流程，不能当成网络重试
      if (error instanceof ApiClientError && error.status === 404) {
        updateConflict({ remoteUpdatedAt: null });
        updateSaveState({ phase: "conflict" });
        pausedRef.current = true;
        return false;
      }
      throw error;
    }
  }

  /**
   * 用写操作的响应刷新「基准版本 / slug / 状态」。
   * slug 以服务端为准写回输入框，否则「本地空串 vs 远端有值」会每轮都判结构脏。
   *
   * @param sentDraft 传入时返回「已提交快照 + 服务端归一化后的 slug」
   */
  function applyServerPost(dto: PostDetailDto, sentDraft?: Draft): Draft {
    postIdRef.current = dto.id;
    postSlugRef.current = dto.slug;
    baseUpdatedAtRef.current = dto.updatedAt;
    statusRef.current = dto.status;
    setStatus(dto.status);
    setPublishedAt(dto.publishedAt ?? null);
    setUpdatedAt(dto.updatedAt);

    if (metaRef.current.slug !== dto.slug) {
      const nextMeta = { ...metaRef.current, slug: dto.slug };
      metaRef.current = nextMeta;
      setMeta(nextMeta);
      latestDraftRef.current = metaToDraft(nextMeta, contentRef.current);
    }
    // 任何写响应都代表服务端 slug 是权威的：清掉「别名待保存」标记，
    // 否则 dirtyNow 里的 `|| slugDirty` 会让页面永远显示未保存
    setSlugDirty(false);

    return sentDraft ? { ...sentDraft, slug: dto.slug } : latestDraftRef.current;
  }

  /**
   * 状态类操作（转草稿 / 切可见性）成功后：按「本地与已保存快照是否一致」推导状态，
   * 而不是无脑置 saved —— 还有未保存改动时不能伪造“已保存”。
   */
  function refreshSaveStateAfterWrite() {
    if (conflictRef.current) return;
    updateSaveState(
      sameDraft(latestDraftRef.current, savedDraftRef.current)
        ? { phase: "idle" }
        : {
            phase: "dirty",
            dirtyKind: dirtyKindOf(latestDraftRef.current, savedDraftRef.current),
          },
    );
  }

  /* ------------------------------ 自动保存 ------------------------------ */

  /**
   * 自动保存：只写正文。
   *
   * 1.5s 防抖后调 autosave 端点（带 updatedAt 乐观并发，冲突 409）。
   * 请求体只有 contentMd：标题 / 摘要 / 别名 / 标签等元信息一律不参与自动保存，
   * 必须由用户点「保存 / 发布」才写库。
   */
  async function runAutoSave() {
    const postId = postIdRef.current;
    if (!postId || conflictRef.current || inFlightRef.current) return;
    if (pausedRef.current) return;

    const draft = latestDraftRef.current;
    const saved = savedDraftRef.current;
    // 正文没变就不发请求：元信息脏着时也保持「未保存」，等用户手动保存
    if (sameContent(draft, saved)) {
      // 没有待保存内容：把可能残留的「未保存」状态收敛掉，别让徽标卡死
      if (saveStateRef.current.phase === "dirty") markDirty();
      return;
    }

    inFlightRef.current = true;
    updateSaveState({ phase: "saving" });

    try {
      // 只提交正文：服务端 autosave 是原子条件更新（带 updatedAt），不会写其它字段
      const result = await autosavePost(postId, {
        contentMd: draft.contentMd,
        updatedAt: baseUpdatedAtRef.current,
      });
      markContentSaved(result.updatedAt, draft.contentMd);
    } catch (error) {
      handleSaveError(error);
    } finally {
      inFlightRef.current = false;
      if (!conflictRef.current && !sameContent(latestDraftRef.current, savedDraftRef.current)) {
        scheduleFlush();
      }
    }
  }

  runAutoSaveRef.current = runAutoSave;

  /* ------------------------------ 交互入口 ------------------------------ */

  function handleMetaChange(patch: Partial<EditorMeta>) {
    const next = { ...metaRef.current, ...patch };
    metaRef.current = next;
    setMeta(next);
    latestDraftRef.current = metaToDraft(next, contentRef.current);

    setFieldErrors((prev) => {
      const keys = Object.keys(patch);
      if (keys.length === 0 || Object.keys(prev).length === 0) return prev;
      const copy = { ...prev };
      let changed = false;
      for (const key of keys) {
        if (copy[key]) {
          delete copy[key];
          changed = true;
        }
      }
      return changed ? copy : prev;
    });

    flushedRef.current = false;
    if (patch.slug !== undefined) setSlugDirty(true);
    // 元信息不参与自动保存：只标脏，等用户点「保存 / 发布」才写库
    markDirty();
  }

  function handleContentChange(markdown: string) {
    contentRef.current = markdown;
    setContentMd(markdown);
    latestDraftRef.current = metaToDraft(metaRef.current, markdown);
    flushedRef.current = false;
    markDirtyAndSchedule();
  }

  /* ---------------------------- AI 摘要建议卡 ---------------------------- */

  /**
   * 调一次摘要端点。
   *
   * - 内容来自当前编辑区（syncEditorContent），而不是已落库的正文：自动保存有 1.5s 防抖，
   *   用户点按钮时很可能还有新输入未 flush，拉库会拿到旧正文；
   * - 前端按 MAX_AI_SUMMARIZE_INPUT_CHARS 做一次传输截断（避免小窗口模型白走一趟网络），
   *   服务端会再按实际 contextWindow 精调，前端不感知模型窗口；
   * - mode === "another" 时往 contentMd 头部塞一个 HTML 注释作为重写提示，
   *   不改后端 schema；服务端会把它当普通文本嗘给模型，模型能读到但不影响摘要输出。
   */
  async function runAiSummary(mode: "first" | "another") {
    if (aiSummaryInFlightRef.current) return;
    const draft = syncEditorContent();
    const title = draft.title.trim();
    if (!title) {
      updateAiSummary({ phase: "error", message: "先写个标题，AI 才能知道这篇文章在讲什么" });
      return;
    }
    const body = draft.contentMd.slice(0, MAX_AI_SUMMARIZE_INPUT_CHARS);
    if (body.replace(/\s+/g, "").length < 20) {
      updateAiSummary({ phase: "error", message: "正文太短，先写点内容再生成摘要" });
      return;
    }
    const hint =
      mode === "another"
        ? "<!-- 上一版摘要不满意，请换一个角度重写：不要重复相同开头，尽量从文章目的 / 面向读者 / 关键结论的其中一项切入。 -->\n"
        : "";

    aiSummaryInFlightRef.current = true;
    updateAiSummary({ phase: "loading" });
    try {
      const dto = await summarizePost({ title, contentMd: hint + body });
      updateAiSummary({ phase: "ready", candidate: dto.summary, model: dto.model });
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 503) {
        updateAiSummary({
          phase: "error",
          message: "还没有配 AI 模型，去「设置 → AI 模型」加一个就能用", 
        });
      } else if (error instanceof ApiClientError && error.status === 429) {
        updateAiSummary({ phase: "error", message: "生成太频繁，稍后再试" });
      } else {
        updateAiSummary({
          phase: "error",
          message: toErrorMessage(error, "生成失败，稍后重试"),
        });
      }
    } finally {
      aiSummaryInFlightRef.current = false;
    }
  }

  /** 采纳：写 meta.summary（不自动落库，需点「保存」）；同时清建议卡 */
  function acceptAiSummary(candidate: string) {
    handleMetaChange({ summary: candidate });
    updateAiSummary({ phase: "idle" });
    toast.success("已采纳 AI 摘要，点「保存」后生效");
  }

  function dismissAiSummary() {
    updateAiSummary({ phase: "idle" });
  }

  /* ---------------------------- AI 封面建议卡 ---------------------------- */

  /**
   * 调一次封面生成端点（标题 + 摘要 → 生图 → 转存图片库）。
   *
   * - 标题必填；摘要取当前表单值（可为空，只依标题构图）；
   * - mode === "another" 时用 hint 要求换构图与配色（每次都是真实扣费，
   *   并发护栏 + 按钮 disabled 双重拦截重复点击）；
   * - 生成的图已进图片库，采纳只是写 meta.cover，不产生新请求。
   */
  async function runAiCover(mode: "first" | "another") {
    if (aiCoverInFlightRef.current) return;
    const draft = syncEditorContent();
    const title = draft.title.trim();
    if (!title) {
      setAiCover({ phase: "error", message: "先写个标题，AI 才能知道该画什么" });
      return;
    }

    aiCoverInFlightRef.current = true;
    setAiCover({ phase: "loading" });
    try {
      const dto = await generatePostCover({
        title,
        summary: metaRef.current.summary.trim() || undefined,
        hint: mode === "another" ? "换一个构图与配色，与上一版明显不同" : undefined,
        spaceId: activeSpace.id,
      });
      setAiCover({ phase: "ready", image: dto.image, model: dto.model });
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 503) {
        setAiCover({
          phase: "error",
          message: "还没有配文生图模型，去「设置 → AI 模型 → 文生图」添加 MiniMax 模型就能用",
        });
      } else if (error instanceof ApiClientError && error.status === 429) {
        setAiCover({ phase: "error", message: "生成太频繁，稍后再试" });
      } else {
        setAiCover({ phase: "error", message: toErrorMessage(error, "生成失败，稍后重试") });
      }
    } finally {
      aiCoverInFlightRef.current = false;
    }
  }

  /** 采纳：写 meta.cover（不自动落库，随自动保存生效）；同时清建议卡 */
  function acceptAiCover(image: { id: string; url: string }) {
    handleMetaChange({ cover: { id: image.id, url: image.url } });
    setAiCover({ phase: "idle" });
    toast.success("已设为封面，保存后生效");
  }

  function dismissAiCover() {
    setAiCover({ phase: "idle" });
  }

  /* ------------------------- AI 别名 / 标签建议卡 ------------------------- */

  /**
   * 调一次别名/标签端点。
   *
   * - 内容来自当前编辑区（syncEditorContent），而不是已落库的正文：自动保存有 1.5s 防抖，
   *   用户点按钮时很可能还有新输入未 flush，拉库会拿到旧正文；
   * - 带上当前空间的已有标签名，让模型优先复用而不是造一堆近义标签；
   * - mode === "another" 时往 contentMd 头部塞一个 HTML 注释作为重写提示，
   *   不改后端 schema；服务端会把它当普通文本喂给模型；
   * - 候选结果与请求状态分开存：重新生成时上一版候选仍留在面板里，不会整张卡消失。
   */
  async function runAiMetadata(mode: "first" | "another", origin: "slug" | "tags") {
    if (aiMetadataInFlightRef.current) return;
    const draft = syncEditorContent();
    const title = draft.title.trim();
    if (!title) {
      updateAiMetadata({
        result: aiMetadataResultRef.current,
        phase: "error",
        origin,
        message: "先写个标题，AI 才能判断文章主题",
      });
      return;
    }
    const hint =
      mode === "another"
        ? "<!-- 上一版别名与标签不满意，请换一个角度：别名侧重另一个关键词，标签换成不同维度的分类。 -->\n"
        : "";
    const body = draft.contentMd.slice(0, MAX_AI_METADATA_INPUT_CHARS);

    aiMetadataInFlightRef.current = true;
    updateAiMetadata({ result: aiMetadataResultRef.current, phase: "loading", origin });
    try {
      const dto = await suggestPostMetadata({
        title,
        contentMd: hint + body,
        existingTags: spaceTags.map((tag) => tag.name),
      });
      updateAiMetadata({
        result: { slug: dto.slug, tags: dto.tags, model: dto.model },
        phase: "ready",
        origin,
      });
    } catch (error) {
      let message = toErrorMessage(error, "生成失败，稍后重试");
      if (error instanceof ApiClientError && error.status === 503) {
        message = "还没有配 AI 模型，去「设置 → AI 模型」加一个就能用";
      } else if (error instanceof ApiClientError && error.status === 429) {
        message = "生成太频繁，稍后再试";
      }
      updateAiMetadata({ result: aiMetadataResultRef.current, phase: "error", origin, message });
    } finally {
      aiMetadataInFlightRef.current = false;
    }
  }

  /**
   * 采纳 AI 建议的别名：写 meta.slug（不自动落库，需点「保存」）。
   *
   * 服务端已把 slug 归一化成合法形态，但空间内是否重名要等保存时才知道
   * （服务端会自动追加 -2 / -3），所以这里不做本地查重。
   */
  function acceptAiSlug(slug: string) {
    handleMetaChange({ slug });
    toast.success("已采纳 AI 生成的 URL 别名，点「保存」后生效");
  }

  /**
   * 采纳 AI 建议的标签：合并进已有标签，不覆盖用户自己选的那几个。
   * 同名去重，空名丢弃。
   */
  function acceptAiTags(names: string[]) {
    const current = metaRef.current.tagNames;
    const merged = [...current];
    for (const name of names) {
      const trimmed = name.trim();
      if (!trimmed) continue;
      if (merged.includes(trimmed)) continue;
      merged.push(trimmed);
    }
    if (merged.length === current.length) {
      toast.info("建议的标签已经在列表里了");
      return;
    }
    handleMetaChange({ tagNames: merged });
    toast.success("已采纳 AI 生成的标签，点「保存」后生效");
  }

  function dismissAiMetadata() {
    updateAiMetadata({ result: null, phase: "idle", origin: "slug" });
  }

  /**
   * 把编辑器里「还没来得及回传」的内容同步到外部 state。
   * listener 的 markdownUpdated 有 200ms 防抖，用户粘贴图片后立刻点保存／发布时，
   * 如果只读 contentRef 会丢掉最近的改动，所以任何显式提交前都必须先同步一次。
   */
  function syncEditorContent(): Draft {
    // 源码模式下 Milkdown 实例停在旧文档（只是被隐藏），此时向它取文会把
    // textarea 里的编辑反向覆盖掉；源码态每次输入都已走 handleContentChange
    // 同步进 contentRef，跳过即可。
    if (bodyModeRef.current === "rich") {
      const markdown = editorApiRef.current?.getMarkdown();
      if (typeof markdown === "string" && markdown !== contentRef.current) {
        contentRef.current = markdown;
        setContentMd(markdown);
        latestDraftRef.current = metaToDraft(metaRef.current, markdown);
      }
    }
    return latestDraftRef.current;
  }

  /**
   * 留空 slug 时把本地候选写回输入框（方案 ②）。
   * 浏览器侧无法把中文转拼音，中文标题返回原 draft；此时提交不带 slug，
   * 编辑模式由服务端沿用当前别名（服务端 SlugSchema 拒绝空串，不能发空串）。
   */
  function materializeSlug(draft: Draft): Draft {
    if (draft.slug.trim()) return draft;
    const candidate = slugCandidateFromTitle(draft.title);
    if (!candidate) return draft;
    const nextMeta = { ...metaRef.current, slug: candidate };
    metaRef.current = nextMeta;
    setMeta(nextMeta);
    const nextDraft = metaToDraft(nextMeta, contentRef.current);
    latestDraftRef.current = nextDraft;
    return nextDraft;
  }

  const handleEditorReady = React.useCallback((api: EditorApi) => {
    editorApiRef.current = api;
    setEditorReady(true);
  }, []);

  /**
   * 显式落盘当前表单（全量 PATCH）。
   *
   * 元信息不参与自动保存，所以「转为草稿 / 切可见性 / 迁移空间」这类状态动作前
   * 必须先把表单写库，否则用户刚改的标题、摘要、标签会被状态操作绕过去而丢失。
   *
   * @returns 保存后的文章详情；冲突 / 校验不通过 / 网络错误时返回 null
   */
  async function persistFields(): Promise<PostDetailDto | null> {
    // 并发护栏：连点「保存 / 转为草稿」时只让一个请求在飞
    if (persistInFlightRef.current) {
      toast.info("正在保存，请稍候");
      return null;
    }
    persistInFlightRef.current = true;
    try {
      return await submitFields();
    } finally {
      persistInFlightRef.current = false;
    }
  }

  /** 落盘当前表单的内部实现：校验 → 版本预检 → 全量 PATCH */
  async function submitFields(): Promise<PostDetailDto | null> {
    const postId = postIdRef.current;
    if (!postId) return null;
    if (conflictRef.current) {
      toast.error("请先处理冲突：重新载入或覆盖");
      return null;
    }
    if (inFlightRef.current) {
      toast.info("正在保存，请稍候");
      return null;
    }

    const validation = validateBeforeSave();
    if (!validation.ok) {
      updateSaveState({ phase: "dirty" });
      return null;
    }
    updateSaveState({ phase: "saving" });

    const draft = materializeSlug(syncEditorContent());
    try {
      // PATCH 无原子锁：先比对版本再提交，不一致进入冲突流程
      if (!(await ensureVersionCurrent())) return null;
      const dto = await updatePost(postId, buildPayload(draft, validation.orderValue));
      applyServerPost(dto);
      markSaved(dto.updatedAt, { ...draft, slug: dto.slug });
      setSlugDirty(false);
      setFieldErrors({});
      return dto;
    } catch (error) {
      handleSaveError(error);
      return null;
    }
  }

  async function saveNow() {
    if (mode === "create") {
      await createArticle(false);
      return;
    }

    const postId = postIdRef.current;
    if (!postId) return;

    window.clearTimeout(timerRef.current);
    setPending("save");

    const previousSlug = postSlugRef.current;
    try {
      const dto = await persistFields();
      if (!dto) return;
      toast.success("已保存");
      if (dto.slug !== previousSlug) {
        router.replace(`/${activeSpace.slug}/posts/${dto.slug}/edit`);
      }
    } finally {
      setPending(null);
    }
  }

  async function createArticle(publishNow: boolean) {
    if (postIdRef.current) return;
    const validation = validateBeforeSave();
    if (!validation.ok) return;

    const draft = materializeSlug(syncEditorContent());
    setPending(publishNow ? "publish" : "create");

    try {
      const dto = await createPost(activeSpace.slug, {
        title: draft.title.trim(),
        slug: resolveSubmitSlug(draft),
        summary: draft.summary,
        contentMd: draft.contentMd,
        visibility: draft.visibility,
        status: publishNow ? "published" : "draft",
        ...(references.length ? { references: references.map(asRef) } : {}),
        tagNames: draft.tagNames,
        seriesId: draft.seriesId,
        seriesOrder: validation.orderValue,
        coverImageId: draft.coverImageId,
      });

      postIdRef.current = dto.id;
      if (references.length) linksUpdated();
      // 服务端可能对空 slug 做了拼音生成：写回输入框，避免本地与服务端漂移
      const nextMeta = { ...metaRef.current, slug: dto.slug };
      metaRef.current = nextMeta;
      setMeta(nextMeta);
      // 快照必须是「真正提交出去的内容」：latestDraftRef 可能含请求期间的新输入
      const submitted = { ...draft, slug: dto.slug };
      savedDraftRef.current = submitted;
      latestDraftRef.current = metaToDraft(nextMeta, contentRef.current);
      statusRef.current = dto.status;
      setStatus(dto.status);
      setPublishedAt(dto.publishedAt ?? null);
      setSlugDirty(false);
      markSaved(dto.updatedAt, submitted);
      toast.success(publishNow ? "已发布" : "草稿已创建");
      router.replace(`/${activeSpace.slug}/posts/${dto.slug}/edit`);
      router.refresh();
    } catch (error) {
      const fields = extractFieldErrors(error);
      setFieldErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? "请检查表单里的字段"
          : toErrorMessage(error, "创建失败，请稍后重试"),
      );
    } finally {
      setPending(null);
    }
  }

  async function publish() {
    if (mode === "create") {
      await createArticle(true);
      return;
    }
    const postId = postIdRef.current;
    if (!postId) return;
    if (conflictRef.current) {
      toast.error("请先处理冲突：重新载入或覆盖");
      return;
    }
    if (inFlightRef.current) {
      toast.info("正在保存，请稍候");
      return;
    }

    const validation = validateBeforeSave();
    if (!validation.ok) return;

    window.clearTimeout(timerRef.current);
    const draft = materializeSlug(syncEditorContent());
    setPending("publish");
    updateSaveState({ phase: "saving" });

    const previousSlug = postSlugRef.current;
    try {
      if (!(await ensureVersionCurrent())) return;
      const dto = await updatePost(postId, buildPayload(draft, validation.orderValue, "published"));
      applyServerPost(dto);
      markSaved(dto.updatedAt, { ...draft, slug: dto.slug });
      setSlugDirty(false);
      setFieldErrors({});

      if (dto.slug !== previousSlug) {
        router.replace(`/${activeSpace.slug}/posts/${dto.slug}/edit`);
      }
      toast.success(dto.status === "published" ? "已发布" : "已保存");
    } catch (error) {
      handleSaveError(error);
    } finally {
      setPending(null);
    }
  }

  async function unpublish() {
    const postId = postIdRef.current;
    if (!postId) return;
    if (conflictRef.current) {
      toast.error("请先处理冲突：重新载入或覆盖");
      return;
    }
    if (inFlightRef.current) {
      toast.info("正在保存，请稍候再转草稿");
      return;
    }

    // 先把表单落盘（含未自动保存的标题 / 标签等），避免状态接口绕过去丢改动
    const flushed = await persistFields();
    if (!flushed) {
      toast.error("还有未保存内容，请先处理保存失败或冲突");
      return;
    }

    setPending("unpublish");
    try {
      const dto = await updatePost(postId, { status: "draft" });
      applyServerPost(dto);
      // 只更新版本与状态；正文若仍有未保存改动，保持 dirty，不能伪造“已保存”
      refreshSaveStateAfterWrite();
      toast.success("已转为草稿");
    } catch (error) {
      handleSaveError(error);
    } finally {
      setPending(null);
    }
  }

  async function toggleVisibility() {
    const postId = postIdRef.current;
    if (!postId) return;
    if (statusRef.current === "draft") {
      toast.error("草稿不能切换可见性，请先发布");
      return;
    }
    if (conflictRef.current) {
      toast.error("请先处理冲突：重新载入或覆盖");
      return;
    }
    if (inFlightRef.current) {
      toast.info("正在保存，请稍候再切换可见性");
      return;
    }

    const target: Visibility = metaRef.current.visibility === "private" ? "public" : "private";
    // 先把表单落盘，避免切换可见性时把未保存的标题 / 标签绕过去
    const flushed = await persistFields();
    if (!flushed) {
      toast.error("还有未保存内容，请先处理保存失败或冲突");
      return;
    }

    setPending("visibility");
    try {
      const dto = await setPostVisibility(postId, target);
      // 以响应为准整体同步可见性：只合并单个字段容易与服务端漂移
      const nextMeta = { ...metaRef.current, visibility: dto.visibility };
      metaRef.current = nextMeta;
      setMeta(nextMeta);
      latestDraftRef.current = metaToDraft(nextMeta, contentRef.current);
      savedDraftRef.current = { ...savedDraftRef.current, visibility: dto.visibility };
      applyServerPost(dto);
      refreshSaveStateAfterWrite();
      // 只有正文脏才需要排自动保存；元信息脏由用户手动保存
      if (!sameContent(latestDraftRef.current, savedDraftRef.current)) scheduleFlush();
      toast.success(target === "public" ? "已切换为公开" : "已切换为私密");
    } catch (error) {
      toast.error(toErrorMessage(error, "切换可见性失败"));
    } finally {
      setPending(null);
    }
  }

  /* --------------------------- 切换保存空间 --------------------------- */

  /**
   * 拉取目标空间的标签 / 系列：切换保存空间后，面板的候选项要跟着换。
   * 拉取失败时保留旧列表：宁可建议项过时，也不要让用户以为这个空间没有标签。
   */
  async function loadSpaceCatalog(target: EditorSpace) {
    const [tagResult, seriesResult] = await Promise.all([
      listSpaceTags(target.slug).catch(() => null),
      listSpaceSeries(target.slug).catch(() => null),
    ]);
    if (tagResult) setSpaceTags(tagResult.items);
    if (seriesResult) setSpaceSeries(seriesResult);
  }

  /**
   * 请求切换保存空间。
   *
   * - 新建：只改本地状态，保存时才落到目标空间；
   * - 编辑：等于把文章迁移过去，已发布的要先二次确认（旧地址会失效）。
   */
  function requestSpaceChange(targetSpaceId: string) {
    const target = spaces.find((item) => item.id === targetSpaceId);
    if (!target || target.id === activeSpace.id) return;
    if (mode === "edit" && statusRef.current === "published") {
      setPendingSpace(target);
      return;
    }
    void applySpaceChange(target);
  }

  /** 执行切换：新建只改本地状态，编辑走服务端迁移 */
  async function applySpaceChange(target: EditorSpace) {
    if (mode === "edit") {
      await moveArticleToSpace(target);
      return;
    }
    setActiveSpace(target);
    void loadSpaceCatalog(target);
    // 系列属于空间，换空间后原系列不再适用
    handleMetaChange({ seriesId: null, seriesOrder: "" });
    toast.success(`将保存到《${target.name}》`);
  }

  /** 二次确认弹窗的确认动作 */
  function confirmSpaceMove() {
    const target = pendingSpace;
    setPendingSpace(null);
    if (!target) return;
    void applySpaceChange(target);
  }

  /**
   * 编辑模式：把已存在的文章迁移到另一个空间。
   *
   * 迁移前先把表单落盘：否则正文会留在旧空间，迁移后版本号对不上；
   * 迁移成功后以服务端返回为准（slug 可能被重分配，系列已清空，标签按名重建）。
   */
  async function moveArticleToSpace(target: EditorSpace) {
    const postId = postIdRef.current;
    if (!postId) return;
    if (conflictRef.current) {
      toast.error("请先处理冲突：重新载入或覆盖");
      return;
    }
    if (inFlightRef.current) {
      toast.info("正在保存，请稍候再切换空间");
      return;
    }

    const flushed = await persistFields();
    if (!flushed) {
      toast.error("还有未保存内容，请先处理保存失败或冲突");
      return;
    }

    setPending("move-space");
    try {
      const dto = await movePostToSpace(postId, target.id);
      const nextMeta: EditorMeta = {
        ...metaRef.current,
        slug: dto.slug,
        seriesId: null,
        seriesOrder: "",
        tagNames: dto.tags,
      };
      metaRef.current = nextMeta;
      setMeta(nextMeta);
      latestDraftRef.current = metaToDraft(nextMeta, contentRef.current);
      savedDraftRef.current = latestDraftRef.current;
      applyServerPost(dto, latestDraftRef.current);
      setActiveSpace(target);
      setFieldErrors({});
      updateConflict(null);
      updateSaveState({ phase: "idle" });
      void loadSpaceCatalog(target);
      toast.success(`已迁移到《${target.name}》`);
      router.replace(`/${target.slug}/posts/${dto.slug}/edit`);
      router.refresh();
    } catch (error) {
      toast.error(toErrorMessage(error, "迁移失败，请稍后重试"));
    } finally {
      setPending(null);
    }
  }

  async function deleteArticle() {
    const postId = postIdRef.current;
    if (!postId) return;
    setPending("delete");
    try {
      await deletePost(postId);
      toast.success("文章已删除");
      router.push(`/${activeSpace.slug}`);
      router.refresh();
    } catch (error) {
      toast.error(toErrorMessage(error, "删除失败"));
      setPending(null);
    }
  }

  async function reloadFromServer() {
    const slug = postSlugRef.current;
    if (!slug) return;
    setPending("reload");
    try {
      const dto = await fetchPost(activeSpace.slug, slug);
      applyServerSnapshot(dto);
      toast.success("已载入最新版本");
    } catch (error) {
      toast.error(toErrorMessage(error, "重新载入失败"));
    } finally {
      setPending(null);
    }
  }

  function applyServerSnapshot(dto: PostDetailDto) {
    const matchedSeriesId = dto.series
      ? (spaceSeries.find((item) => item.slug === dto.series?.slug)?.id ?? null)
      : null;

    const nextMeta: EditorMeta = {
      title: dto.title,
      slug: dto.slug,
      summary: dto.summary,
      tagNames: dto.tags,
      seriesId: matchedSeriesId,
      seriesOrder: dto.series?.order == null ? "" : String(dto.series.order),
      visibility: dto.visibility,
      cover: dto.coverImage ? { id: dto.coverImage.id, url: imageSrc(dto.coverImage.id) } : null,
    };

    metaRef.current = nextMeta;
    setMeta(nextMeta);
    contentRef.current = dto.contentMd;
    setContentMd(dto.contentMd);
    latestDraftRef.current = metaToDraft(nextMeta, dto.contentMd);
    savedDraftRef.current = latestDraftRef.current;
    postSlugRef.current = dto.slug;
    baseUpdatedAtRef.current = dto.updatedAt;
    setUpdatedAt(dto.updatedAt);
    statusRef.current = dto.status;
    setStatus(dto.status);
    setPublishedAt(dto.publishedAt ?? null);
    setSlugDirty(false);
    setFieldErrors({});
    updateConflict(null);
    // 内容已与服务器一致：回到「已同步」而不是伪造一次「已保存」
    updateSaveState({ phase: "idle" });
    retryAttemptRef.current = 0;
    pausedRef.current = false;
    errorToastShownRef.current = false;
    flushedRef.current = false;
    window.clearTimeout(timerRef.current);
    sourceHistory.reset();
    editorApiRef.current?.setMarkdown(dto.contentMd, true);
  }

  async function overwriteRemote() {
    const postId = postIdRef.current;
    if (!postId) return;
    const validation = validateBeforeSave();
    if (!validation.ok) return;

    setPending("overwrite");
    updateSaveState({ phase: "saving" });
    const draft = materializeSlug(syncEditorContent());
    const previousSlug = postSlugRef.current;
    try {
      // 强制覆盖语义：不比对版本，直接用当前编辑内容写服务端
      const dto = await updatePost(postId, buildPayload(draft, validation.orderValue));
      updateConflict(null);
      applyServerPost(dto);
      markSaved(dto.updatedAt, { ...draft, slug: dto.slug });
      setSlugDirty(false);
      if (dto.slug !== previousSlug) {
        router.replace(`/${activeSpace.slug}/posts/${dto.slug}/edit`);
      }
      toast.success("已用当前内容覆盖服务端版本");
    } catch (error) {
      handleSaveError(error);
    } finally {
      setPending(null);
    }
  }

  function goBack() {
    const href = `/${activeSpace.slug}`;
    if (!dirtyRef.current) {
      router.push(href);
      return;
    }
    setLeaveIntent({ href, fromHistory: false });
  }

  function switchBodyMode(next: BodyMode) {
    if (next === bodyMode || uploading) return;
    // 离开富文本前把编辑器里尚未回传的防抖内容同步过来（进预览 / 源码都吃这一口）
    if (bodyMode === "rich") {
      const before = contentRef.current;
      const draft = syncEditorContent();
      if (before !== draft.contentMd) {
        sourceHistory.reset();
        flushedRef.current = false;
        markDirtyAndSchedule();
      }
    }
    // 回富文本时把源码里的改动灌回编辑器（内容一致时 setMarkdown 内部直接跳过）
    if (next === "rich") editorApiRef.current?.setMarkdown(contentRef.current);
    setBodyMode(next);
  }

  function travel(redo: boolean) {
    if (source) sourceHistory.travel(redo);
    else editorApiRef.current?.history(redo);
  }

  function format(action: FormatAction) {
    if (sourceRef.current) applySourceFormat(sourceRef.current, action, sourceHistory.record);
    else editorApiRef.current?.format(action);
  }

  function handleBodyShortcut(event: React.KeyboardEvent<HTMLDivElement>) {
    if (preview || event.nativeEvent.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
    const target = event.target as HTMLElement;
    if (target !== sourceRef.current && !target.closest(".ProseMirror")) return;
    const key = event.key?.toLowerCase();
    const action = key === "b" ? "bold" : key === "i" ? "italic" : key === "k" ? "link" : null;
    if (key !== "z" && key !== "y" && (!action || event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === "z" || key === "y") travel(key === "y" || event.shiftKey);
    else if (action) format(action);
  }

  /** 源码 textarea 里 Tab 补两个空格，而不是把焦点丢给下一个控件 */
  function handleSourceKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Tab" || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const el = event.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd ?? start;
    sourceHistory.record(`${el.value.slice(0, start)}  ${el.value.slice(end)}`);
    // 受控 value 回填后浏览器会把光标顶到末尾，等这一帧渲染完再手动归位
    window.requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 2;
    });
  }

  async function handleInsertImages(files: FileList | null) {
    if (!files || files.length === 0) return;
    const inserted = await editorApiRef.current?.insertImages(Array.from(files));
    if (typeof inserted === "number" && inserted > 0) {
      const markdown = editorApiRef.current?.getMarkdown();
      if (typeof markdown === "string" && markdown !== contentRef.current) {
        handleContentChange(markdown);
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  /* ------------------------------ 离开 / 快捷键 ------------------------------ */

  const dirtyNow =
    mode === "create"
      ? references.length > 0 || latestDraftRef.current.title.trim() !== "" ||
        latestDraftRef.current.contentMd.trim() !== ""
      : !sameDraft(latestDraftRef.current, savedDraftRef.current) || slugDirty;
  const dirtyRef = React.useRef(false);
  dirtyRef.current = dirtyNow;

  /**
   * 离开页面前的最后一搏：用 keepalive fetch 把正文 autosave 出去。
   *
   * - App Router 客户端导航不触发 beforeunload，所以点击拦截 / 后退确认里主动调用；
   * - 刷新 / 关闭走 beforeunload，同一函数，flushedRef 防重；
   * - keepalive 有 64KB 总预算（含 header），超限就不发、只给明确提示，绝不静默丢稿；
   * - 只发 autosave 且只带 contentMd（带 updatedAt 乐观锁）：冲突时服务端拒绝，不会静默覆盖；
   *   元信息（标题 / 别名 / 标签等）不参与自动保存，脏了就给提示，由用户回编辑页手动保存。
   */
  function flushOnUnload() {
    if (flushedRef.current) return;
    const postId = postIdRef.current;
    if (!postId) {
      if (dirtyRef.current) toast.warning("文章尚未创建，离开后当前内容不会保留");
      return;
    }
    if (conflictRef.current) return;

    let draft: Draft;
    try {
      draft = syncEditorContent();
    } catch {
      draft = latestDraftRef.current;
    }
    if (sameDraft(draft, savedDraftRef.current)) return;

    // 正文没变但元信息脏：没有正文可提交，直接提醒设置未保存
    if (sameContent(draft, savedDraftRef.current)) {
      toast.warning("标题、别名等设置尚未保存，离开后不会保留");
      return;
    }

    const payload = JSON.stringify({
      contentMd: draft.contentMd,
      updatedAt: baseUpdatedAtRef.current,
    });
    const size = new Blob([payload]).size;
    if (size > KEEPALIVE_MAX_BYTES) {
      toast.warning("正文超过 64KB，离开时无法自动提交，请返回后手动保存");
      return;
    }

    flushedRef.current = true;
    void fetch(apiPath(`/posts/${encodeURIComponent(postId)}/autosave`), {
      method: "POST",
      headers: { "content-type": "application/json", ...csrfHeadersSync() },
      body: payload,
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);

    if (!sameDraft(draft, savedDraftRef.current)) {
      toast.warning("标题、别名、标签等设置未能随离开保存，请回到编辑页确认");
    }
  }

  const flushOnUnloadRef = React.useRef(flushOnUnload);
  flushOnUnloadRef.current = flushOnUnload;

  /** 「重试保存」：清空重试计数并立即再试一次（常驻错误横幅的按钮） */
  function retrySave() {
    if (inFlightRef.current) {
      toast.info("正在保存，请稍候");
      return;
    }
    window.clearTimeout(timerRef.current);
    retryAttemptRef.current = 0;
    pausedRef.current = false;
    errorToastShownRef.current = false;
    updateSaveState({ phase: "dirty" });
    // 正文脏就重试自动保存；只有元信息脏时走手动保存（全量 PATCH）
    if (!sameContent(latestDraftRef.current, savedDraftRef.current)) {
      void runAutoSaveRef.current();
      return;
    }
    void saveNow();
  }

  function cancelLeave() {
    setLeaveIntent(null);
  }

  function confirmLeave() {
    const intent = leaveIntent;
    setLeaveIntent(null);
    if (!intent) return;
    // 先把正文尽力发出去，再执行导航
    flushOnUnloadRef.current();
    if (intent.fromHistory) {
      allowPopRef.current = true;
      window.history.back();
      return;
    }
    router.push(intent.href);
  }

  React.useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      // 刷新 / 关闭前先把正文 flush 出去（keepalive 能在卸载后继续完成）
      flushOnUnloadRef.current();
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  /** 站内链接点击拦截：脏状态下阻止默认导航并弹阻断式确认 */
  React.useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (!dirtyRef.current) return;
      if (event.defaultPrevented) return;
      // 新标签 / 新窗口 / 下载 / 中键右键都不属于「离开当前页」
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (event.button !== 0) return;

      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#")) return;

      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname.startsWith("/api/")) return;
      // 同页（仅 hash / query 变化）不算离开
      if (url.pathname === window.location.pathname && url.search === window.location.search) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setLeaveIntent({ href: `${url.pathname}${url.search}`, fromHistory: false });
    };

    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, []);

  /** 浏览器后退 / 前进：popstate 不可取消，先复位 URL 再弹阻断确认 */
  React.useEffect(() => {
    const handlePopState = () => {
      if (allowPopRef.current) {
        allowPopRef.current = false;
        return;
      }
      if (!dirtyRef.current) return;

      const target = `${window.location.pathname}${window.location.search}`;
      window.history.pushState(null, "", currentPathRef.current || window.location.pathname);
      setLeaveIntent({ href: target, fromHistory: true });
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  React.useEffect(() => {
    currentPathRef.current = `${pathname}${window.location.search}`;
  }, [pathname]);

  // 拉一次 LLM 配置列表：失败/为空时直接不渲染 AI 按钮，避免可点但总报错的坑位。
  // 判定口径跟 resolveRuntimeCredentials 保持一致：内置供应商强制 hasApiKey，
  // openai_compatible 允许无 Key（本地自建）。
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await listLlmModelConfigs();
        if (cancelled) return;
        const usable = list.items.some((item) => {
          const preset = LLM_PROVIDER_PRESETS[item.provider] as { apiKeyRequired?: boolean } | undefined;
          return item.hasApiKey || preset?.apiKeyRequired === false;
        });
        setAiSummaryEnabled(usable);
      } catch {
        // 接口失败（未登录 / 网络）一律降级为不显示 AI 按钮，不影响自动保存
        if (!cancelled) setAiSummaryEnabled(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 文生图配置同样拉一次：MiniMax 必须带 Key，没有可用配置就不渲染封面 AI 按钮。
  // 与 LLM 探测分开降级：对话模型没配不影响封面生成，反之亦然。
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await listImageGenModelConfigs();
        if (!cancelled) setAiCoverEnabled(list.items.some((item) => item.hasApiKey));
      } catch {
        if (!cancelled) setAiCoverEnabled(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveHandlerRef = React.useRef({ save: () => undefined as void });
  saveHandlerRef.current = { save: () => void saveNow() };

  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      // 合成派发的 keydown 可能没有 key，直接读会抛错
      if (!event.key) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      saveHandlerRef.current.save();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // 卸载时先 flush 再清理：原来只 clearTimeout，1.5s 防抖窗口内导航会静默丢稿
  React.useEffect(
    () => () => {
      flushOnUnloadRef.current();
      window.clearTimeout(timerRef.current);
    },
    [],
  );

  /* --------------------------------- 渲染 --------------------------------- */

  const wordCount = React.useMemo(() => countChars(contentMd), [contentMd]);
  const isPublished = status === "published";
  const busy = pending !== null;

  const saveLabel =
    saveState.phase === "saving"
      ? "保存中…"
      : saveState.phase === "saved"
        ? `已保存 ${formatDateTime(saveState.savedAt, "HH:mm")}`
        : saveState.phase === "error"
          ? "保存失败"
          : saveState.phase === "conflict"
            ? "有冲突"
            : saveState.phase === "dirty"
              ? saveState.dirtyKind === "settings"
                ? "设置未保存"
                : saveState.dirtyKind === "content"
                  ? "正文未保存"
                  : "未保存"
              : mode === "create"
                ? "未创建"
                : "已同步";

  const saveTone =
    saveState.phase === "error" || saveState.phase === "conflict"
      ? "text-destructive"
      : saveState.phase === "saved"
        ? "text-primary"
        : "text-muted-foreground";

  const metaPanelProps = {
    spaceId: activeSpace.id,
    // 私密空间会按住内部公开文章，面板需要据此说明真实可达性
    spaceVisibility: activeSpace.visibility,
    // 对外不可达的已发布文章：给出分享管理入口（私密文章、或私密空间里的公开文章）
    shareHref:
      mode === "edit" && meta.slug ? `/${activeSpace.slug}/posts/${meta.slug}/share` : null,
    mode,
    status,
    meta,
    tags: spaceTags,
    series: spaceSeries,
    // 切换保存空间：自己的全部空间，编辑模式下切换即迁移文章
    spaces,
    activeSpaceId: activeSpace.id,
    onRequestSpaceChange: requestSpaceChange,
    // 系列下拉的数据随空间走：切换空间后重拉一份，新建系列后也能刷新
    onRefreshSeries: () => {
      void loadSpaceCatalog(activeSpace);
      router.refresh();
    },
    saveState,
    slugDirty,
    wordCount,
    updatedAt,
    publishedAt,
    fieldErrors,
    pending,
    onMetaChange: handleMetaChange,
    onSave: () => void saveNow(),
    onPublish: () => void publish(),
    onUnpublish: () => void unpublish(),
    onToggleVisibility: () => void toggleVisibility(),
    onDelete: () => void deleteArticle(),
    // AI 摘要
    aiSummaryEnabled,
    aiSummary,
    onRunAiSummary: (mode: "first" | "another") => void runAiSummary(mode),
    onAcceptAiSummary: acceptAiSummary,
    onDismissAiSummary: dismissAiSummary,
    // AI 封面
    aiCoverEnabled,
    aiCover,
    onRunAiCover: (mode: "first" | "another") => void runAiCover(mode),
    onAcceptAiCover: acceptAiCover,
    onDismissAiCover: dismissAiCover,
    // AI 别名 / 标签
    aiMetadata,
    onRunAiMetadata: (mode: "first" | "another", origin: "slug" | "tags") =>
      void runAiMetadata(mode, origin),
    onAcceptAiSlug: acceptAiSlug,
    onAcceptAiTags: acceptAiTags,
    onDismissAiMetadata: dismissAiMetadata,
  };

  return (
    <div className="editor-shell min-h-dvh lg:flex lg:min-h-0 lg:flex-1 lg:flex-col"
      data-focused={focus.focused} data-split={split}>
      <header className="sticky top-0 z-30 border-b border-border/60 bg-background">
        <div className="editor-actions mx-auto grid w-full grid-cols-[minmax(0,1fr)_auto] items-center px-3 sm:px-5 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <div className="flex min-w-0 items-center gap-2 py-2">
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              aria-label="返回空间页"
              title="返回空间页"
              onClick={goBack}
            >
              <ArrowLeftIcon aria-hidden />
            </Button>

            <div className="min-w-0 flex-1 px-0.5">
              <p className="truncate text-sm font-medium">
                {meta.title.trim() || (mode === "create" ? "新文章" : "未命名文章")}
              </p>
              <p className="hidden truncate text-xs text-muted-foreground lg:block">
                {activeSpace.name} · {status === "draft" ? "草稿" : "已发布"} ·{" "}
                {meta.visibility === "private" ? "私密" : "公开"}
              </p>
              <p className={cn("truncate text-xs lg:hidden", saveTone)} aria-live="polite">
                {saveLabel}
              </p>
            </div>
          </div>

          <div className="col-span-2 row-start-2 flex items-center justify-center gap-2 border-t border-border/60 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:border-0">
            <div
              role="group"
              aria-label="正文编辑模式"
              className="flex flex-1 items-center justify-center gap-1"
            >
              {BODY_MODES.map((item) => {
                const Icon = item.icon;
                if (item.key === "split" && !desktop) return null;
                const active = (bodyMode === "split" && !desktop ? "source" : bodyMode) === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    aria-label={item.label}
                    title={item.title}
                    disabled={uploading || (item.key === "rich" && !editorReady)}
                    className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary disabled:opacity-50"
                    onClick={() => switchBodyMode(item.key)}
                  >
                    <Icon className="size-4" aria-hidden />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="col-start-2 row-start-1 flex items-center justify-end gap-1 lg:col-start-3 lg:gap-2">
            <span
              className={cn(
                "hidden items-center gap-1.5 pr-1 text-xs tabular-nums xl:inline-flex",
                saveTone,
              )}
              aria-live="polite"
            >
              {saveState.phase === "saving" && (
                <Loader2Icon className="size-3 animate-spin" aria-hidden />
              )}
              {(saveState.phase === "error" || saveState.phase === "conflict") && (
                <CircleAlertIcon className="size-3" aria-hidden />
              )}
              {saveLabel}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              aria-label="打开文章信息面板"
              title="文章信息"
              onClick={() => setMetaOpen(true)}
            >
              <PanelRightIcon aria-hidden />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              aria-label="立即保存"
              title="立即保存（⌘/Ctrl+S）"
              className="text-muted-foreground"
              disabled={busy}
              onClick={() => void saveNow()}
            >
              <SaveIcon aria-hidden />
            </Button>

            {/* 主位固定给「发布 / 更新」：转为草稿属于状态降级，已下沉到右侧发布卡片并加二次确认 */}
            <Button type="button" size="lg" disabled={busy} onClick={() => void publish()}>
              {pending === "publish" || pending === "create" ? (
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <SendIcon className="size-3.5" aria-hidden />
              )}
              {isPublished ? "更新" : "发布"}
            </Button>
          </div>
        </div>
        <div className="writing-tools flex items-center justify-between gap-1 border-t px-3 sm:px-5">
          <button type="button" title="文章大纲" aria-label="文章大纲" aria-pressed={showOutline}
            onClick={() => setOutline(!showOutline)}
            className="hidden items-center gap-2 rounded-lg px-2 py-2 text-sm text-muted-foreground hover:bg-accent aria-pressed:text-primary lg:flex">
            <ListTree size={16} /> 大纲
          </button>
          {!preview && (
            <div className="writing-formats flex min-w-0 items-center overflow-x-auto">
              <WritingTools format={format} travel={travel} />
              {bodyMode === "rich" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-lg"
                  aria-label="插入图片"
                  title="插入图片（仅 WYSIWYG 模式）"
                  className="shrink-0 text-muted-foreground"
                  disabled={!editorReady || busy || uploading || bodyMode !== "rich"}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploading ? (
                    <Loader2Icon className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <ImagePlusIcon aria-hidden />
                  )}
                </Button>
              )}
            </div>
          )}
          {split && (
            <button type="button" aria-label="同步滚动" aria-pressed={panes.linked}
              title={panes.linked ? "关闭同步滚动" : "开启同步滚动"}
              className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-2 text-sm text-muted-foreground hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary"
              onClick={() => panes.setLinked(!panes.linked)}>
              {panes.linked ? <Link2 size={16} /> : <Unlink2 size={16} />}同步滚动
            </button>
          )}
          <FocusControls {...focus} label={preview ? "专注阅读" : "专注写作"} />
        </div>
      </header>

      {conflict && (
        <div role="alert" className="border-b border-destructive/30 bg-destructive/10">
          <div className="mx-auto flex w-full max-w-[78rem] flex-wrap items-center gap-2 px-3 py-2 sm:px-5">
            <CircleAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden />
            <p className="min-w-0 flex-1 text-xs leading-relaxed">
              内容已在别处更新。重新载入会丢弃这里的改动；覆盖会把当前编辑写入服务端。
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void reloadFromServer()}
            >
              {pending === "reload" ? (
                <Loader2Icon className="size-3 animate-spin" aria-hidden />
              ) : (
                <RotateCcwIcon className="size-3" aria-hidden />
              )}
              重新载入
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy}
              onClick={() => void overwriteRemote()}
            >
              用我的版本覆盖
            </Button>
          </div>
        </div>
      )}

      {/* 保存失败常驻警示：不因 toast 消失而丢失错误信息，随时可点重试 */}
      {saveState.phase === "error" && !conflict && (
        <div role="alert" className="border-b border-destructive/30 bg-destructive/10">
          <div className="mx-auto flex w-full max-w-[78rem] flex-wrap items-center gap-2 px-3 py-2 sm:px-5">
            <CircleAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden />
            <p className="min-w-0 flex-1 text-xs leading-relaxed">
              {saveState.message ?? "保存失败"}
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={retrySave}
            >
              <RotateCcwIcon className="size-3" aria-hidden />
              重试保存
            </Button>
          </div>
        </div>
      )}

      <div className="flex w-full lg:min-h-0 lg:flex-1">
        {showOutline && (
          <aside className="flex w-56 shrink-0 flex-col border-e bg-muted/25 px-2 xl:w-64">
            <Outline content={contentMd} source={sourceRef} preview={preview} />
          </aside>
        )}
        <section aria-label="文章编辑区" className={cn(
          "mx-auto w-full min-w-0 flex-1 px-5 py-6 sm:px-10 lg:flex lg:min-h-0 lg:flex-col lg:py-7",
          !split && "max-w-[53rem]",
        )}>
          <label htmlFor="post-title-input" className="sr-only">
            文章标题
          </label>
          <textarea
            id="post-title-input"
            rows={1}
            readOnly={preview}
            value={meta.title}
            maxLength={200}
            placeholder="无标题文章"
            aria-invalid={fieldErrors.title ? true : undefined}
            onChange={(event) => handleMetaChange({ title: event.target.value })}
            className="block overflow-y-auto lg:max-h-[22dvh] w-full shrink-0 resize-none border-0 bg-transparent p-0 font-serif text-[1.75rem] leading-tight font-semibold tracking-tight outline-none [field-sizing:content] caret-primary placeholder:text-muted-foreground/65 aria-invalid:text-destructive sm:text-[2.25rem]"
          />
          {fieldErrors.title && (
            <p className="mt-1 text-xs text-destructive" role="alert">
              {fieldErrors.title}
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground lg:hidden">
            {status === "draft" ? "草稿" : "已发布"} ·{" "}
            {meta.visibility === "private" ? "私密" : "公开"} · {wordCount} 字
          </p>

          {preview && meta.summary.trim() && (
            <p className="mt-4 max-h-[15dvh] shrink-0 overflow-auto border-s-2 border-primary/40 ps-4 text-sm leading-relaxed wrap-anywhere text-muted-foreground">
              {meta.summary}
            </p>
          )}
          <div
            aria-hidden
            className="mt-5 h-px shrink-0 bg-border/70"
          />

          {/* 双栏时两侧各自滚动，短稿可点击空白处聚焦。 */}
          <div
            className={cn("mt-3 min-w-0 lg:min-h-0 lg:flex-1",
              split ? "grid grid-rows-1 overflow-hidden" : "lg:overflow-y-auto")}
            style={split ? { gridTemplateColumns: `minmax(0, ${panes.width}fr) 20px minmax(0, ${100 - panes.width}fr)` } : undefined}
            onKeyDownCapture={handleBodyShortcut}
            onClick={(event) => {
              if (event.target === event.currentTarget && bodyMode === "rich") {
                editorApiRef.current?.focus();
              }
            }}
          >
            {/* 编辑器常驻只隐藏：与预览态同一策略，保留 ProseMirror 实例与 undo 历史 */}
            <div className={bodyMode === "rich" ? "block" : "hidden"}>
              <MilkdownEditor
                initialMarkdown={post?.contentMd ?? ""}
                spaceId={activeSpace.id}
                ariaLabel="Markdown 正文编辑器"
                onChange={markdown => {
                  if (bodyModeRef.current === "rich" && markdown !== contentRef.current) {
                    sourceHistory.reset();
                    handleContentChange(markdown);
                  }
                }}
                onReady={handleEditorReady}
                onUploadingChange={setUploading}
              />
            </div>

            {source && (
              <textarea
                ref={sourceRef}
                value={contentMd}
                aria-label="Markdown 源码编辑"
                placeholder="直接书写 Markdown 源码…"
                spellCheck={false}
                onChange={event => {
                  const input = event.nativeEvent as InputEvent;
                  sourceHistory.record(event.target.value, input.inputType, input.isComposing);
                }}
                onKeyDown={handleSourceKeyDown}
                className="md-source-editor"
              />
            )}

            {split && <SplitHandle width={panes.width} setWidth={panes.setWidth} />}
            {(preview || split) && (
              <div ref={previewRef} className={cn("min-w-0", split && "overflow-y-auto ps-4 pe-2")}>
                {preview && meta.cover && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img alt="" className="mb-6 max-h-[50dvh] w-full rounded-xl object-cover" src={meta.cover.url} />
                )}
                <MarkdownPreview content={split ? deferredContent : contentMd} />
              </div>
            )}
          </div>
        </section>
      </div>
      <div className="writing-status hidden shrink-0 items-center gap-4 border-t px-6 py-2 text-xs text-muted-foreground lg:flex">
        <span>{wordCount} 字</span>
        <span>约 {minutes} 分钟</span>
        <span className={cn("ms-auto", saveTone)}>{saveLabel}</span>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        multiple
        className="sr-only"
        aria-label="选择要插入的图片"
        onChange={(event) => void handleInsertImages(event.target.files)}
      />

      <Sheet open={metaOpen} onOpenChange={setMetaOpen}>
        <SheetContent
          side="right"
          className="glass-panel w-[min(23rem,94vw)] overflow-y-auto sm:max-w-sm"
        >
          <SheetHeader>
            <SheetTitle className="font-serif">文章信息</SheetTitle>
            <SheetDescription>关联资料、标题、封面、系列、标签与发布设置</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-10">
            {post ? <ReferencePanel editor source={{ type: "post", id: post.id }} />
              : <PendingReferences items={references} onChange={setReferences} disabled={pending !== null} />}
            <MetaPanel idPrefix="sheet" {...metaPanelProps} />
          </div>
        </SheetContent>
      </Sheet>

      {/* 脏状态下的阻断式离开确认：点击捕获 / popstate 切入，确认后先 flush 再导航 */}
      <AlertDialog
        open={leaveIntent !== null}
        onOpenChange={(open) => {
          if (!open) cancelLeave();
        }}
      >
        <AlertDialogContent className="glass-panel">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-serif">还有未保存的改动</AlertDialogTitle>
            <AlertDialogDescription>
              离开前会自动保存一次正文；标题、别名、标签等设置不会自动保存，需要先点「保存」。
              确定离开吗？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>留在这里</AlertDialogCancel>
            <AlertDialogAction onClick={confirmLeave}>保存正文并离开</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 已发布文章换空间：原地址会失效，迁移前先确认 */}
      <AlertDialog
        open={pendingSpace !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSpace(null);
        }}
      >
        <AlertDialogContent className="glass-panel">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-serif">
              把《{meta.title.trim() || "未命名"}》迁移到《{pendingSpace?.name}》？
            </AlertDialogTitle>
            <AlertDialogDescription>
              迁移后原空间下的这篇文章地址会失效（404），系列归属会被清空，标签按名字在新空间重建；已生成的分享链接仍然可用。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
            {/* 不调 preventDefault：让弹窗即时收起，失败原因由 toast 承载 */}
            <AlertDialogAction disabled={busy} onClick={confirmSpaceMove}>
              确认迁移
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
