"use client";

/**
 * 元信息面板：桌面固定在右侧，移动端放进 Sheet（同一组件双实例，id 用 idPrefix 隔离）。
 * 只负责展示与受控回调，保存 / 发布 / 删除的编排都在 editor-host。
 */
import * as React from "react";
import Link from "next/link";
import {
  CalendarClockIcon,
  FileTextIcon,
  FolderIcon,
  TagsIcon,
  CircleAlertIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  LockIcon,
  SaveIcon,
  SendIcon,
  Share2Icon,
  SparklesIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import type { SeriesDto, TagDto, Visibility } from "@maple/shared";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CoverPicker } from "./cover-picker";
import { TagInput } from "./tag-input";
import type {
  AiCoverState,
  AiMetadataCandidate,
  AiMetadataState,
  AiSummaryState,
  EditorMeta,
  EditorMode,
  EditorSpace,
  EditorStatus,
  FieldErrors,
  SaveState,
} from "./types";

const NO_SERIES = "__none__";

/**
 * AI 摘要建议卡（只在 phase !== idle 时渲染）。
 *
 * loading：一行骨架屏，不给用户“卸了”的安心感；
 * ready：展示候选文本 + 采纳/换一个/忽略 三个按钮，采纳才写 meta.summary；
 * error：一行红字 + 重试，不阻断手动输入。
 */
function SummarySuggestionCard(options: {
  state: Exclude<AiSummaryState, { phase: "idle" }>;
  onAccept: (candidate: string) => void;
  onRegenerate: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { state, onAccept, onRegenerate, onRetry, onDismiss } = options;

  if (state.phase === "loading") {
    return (
      <div
        className="editor-surface space-y-2 p-2.5 text-xs text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
        <div className="h-3 w-full animate-pulse rounded bg-muted" />
        <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
        <p className="pt-0.5">AI 正在阅读正文…</p>
      </div>
    );
  }

  if (state.phase === "error") {
    return (
      <div
        className="flex flex-wrap items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs"
        role="alert"
      >
        <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
        <p className="min-w-0 flex-1 leading-relaxed text-destructive">{state.message}</p>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-6 px-1.5 text-xs"
            onClick={onRetry}
          >
            重试
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-6 px-1.5 text-xs text-muted-foreground"
            onClick={onDismiss}
          >
            关闭
          </Button>
        </div>
      </div>
    );
  }

  // ready
  return (
    <div className="editor-surface space-y-2 rounded-md border-primary/30 bg-primary/5 p-2.5">
      <p className="text-[0.65rem] tracking-wide text-muted-foreground uppercase">
        AI 建议 · by {state.model.displayName}
      </p>
      <p className="text-xs leading-relaxed text-foreground whitespace-pre-line">
        {state.candidate}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          className="h-6"
          onClick={() => onAccept(state.candidate)}
        >
          采纳
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="h-6"
          onClick={onRegenerate}
        >
          换一个
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-6 text-muted-foreground hover:text-foreground"
          onClick={onDismiss}
        >
          忽略
        </Button>
      </div>
    </div>
  );
}

/**
 * AI 封面建议卡（只在 phase !== idle 时渲染）。
 *
 * 与摘要建议卡同构，但候选是一张图：loading 给 16:9 骨架屏（生图要 10~60s，
 * 比摘要慢得多，文案要把等待预期讲清楚）；ready 展示预览 + 采纳/换一个/忽略，
 * 并说明图已存进图片库、每次生成消耗额度；error 一行红字 + 重试。
 */
function CoverSuggestionCard(options: {
  state: Exclude<AiCoverState, { phase: "idle" }>;
  onAccept: (image: { id: string; url: string }) => void;
  onRegenerate: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { state, onAccept, onRegenerate, onRetry, onDismiss } = options;

  if (state.phase === "loading") {
    return (
      <div
        className="editor-surface space-y-2 p-2.5 text-xs text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        <div className="aspect-video w-full animate-pulse rounded-md bg-muted" />
        <p>AI 正在绘制封面，约需 10~60 秒，可以先继续写正文…</p>
      </div>
    );
  }

  if (state.phase === "error") {
    return (
      <div
        className="flex flex-wrap items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs"
        role="alert"
      >
        <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
        <p className="min-w-0 flex-1 leading-relaxed text-destructive">{state.message}</p>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-6 px-1.5 text-xs"
            onClick={onRetry}
          >
            重试
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-6 px-1.5 text-xs text-muted-foreground"
            onClick={onDismiss}
          >
            关闭
          </Button>
        </div>
      </div>
    );
  }

  // ready
  return (
    <div className="editor-surface space-y-2 rounded-md border-primary/30 bg-primary/5 p-2.5">
      <p className="text-[0.65rem] tracking-wide text-muted-foreground uppercase">
        AI 封面 · by {state.model.displayName}
      </p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={state.image.url}
        alt="AI 生成的封面候选"
        className="aspect-video w-full rounded-md border border-border object-cover"
      />
      <p className="text-[0.65rem] leading-relaxed text-muted-foreground">
        已存入图片库；采纳后随保存生效，不采纳可在图片库里删除。
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          className="h-6"
          onClick={() => onAccept({ id: state.image.id, url: state.image.url })}
        >
          采纳
        </Button>
        <Button type="button" variant="outline" size="xs" className="h-6" onClick={onRegenerate}>
          换一个
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-6 text-muted-foreground hover:text-foreground"
          onClick={onDismiss}
        >
          忽略
        </Button>
      </div>
    </div>
  );
}

/**
 * AI 别名建议卡（只在 phase === "ready" 时渲染）。
 *
 * 与摘要建议卡同构：展示候选 + 采纳/换一个/忽略，采纳才写 meta.slug。
 */
function SlugSuggestionCard(options: {
  state: AiMetadataCandidate;
  onAccept: (slug: string) => void;
  onRegenerate: () => void;
  onDismiss: () => void;
}) {
  const { state, onAccept, onRegenerate, onDismiss } = options;
  return (
    <div className="editor-surface space-y-2 rounded-md border-primary/30 bg-primary/5 p-2.5">
      <p className="text-[0.65rem] tracking-wide text-muted-foreground uppercase">
        AI 建议 · by {state.model.displayName}
      </p>
      <p className="font-mono text-xs break-all text-foreground">{state.slug}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="xs" className="h-6" onClick={() => onAccept(state.slug)}>
          采纳
        </Button>
        <Button type="button" variant="outline" size="xs" className="h-6" onClick={onRegenerate}>
          换一个
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-6 text-muted-foreground hover:text-foreground"
          onClick={onDismiss}
        >
          忽略
        </Button>
      </div>
    </div>
  );
}

/**
 * AI 标签建议卡（只在 phase === "ready" 时渲染）。
 *
 * 标签给的是一组候选而不是单一答案：点单个 chip 只加那一个，「全部采纳」一次性合并。
 * 与 TagInput 自己的候选 chip 区分开——这里带 AI 标记，风格上用实心描边。
 */
function TagSuggestionCard(options: {
  state: AiMetadataCandidate;
  onAccept: (names: string[]) => void;
  onRegenerate: () => void;
  onDismiss: () => void;
}) {
  const { state, onAccept, onRegenerate, onDismiss } = options;
  if (state.tags.length === 0) return null;
  return (
    <div className="editor-surface space-y-2 rounded-md border-primary/30 bg-primary/5 p-2.5">
      <p className="text-[0.65rem] tracking-wide text-muted-foreground uppercase">
        AI 建议 · by {state.model.displayName}
      </p>
      <div className="flex flex-wrap gap-1">
        {state.tags.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => onAccept([tag])}
            className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-primary/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            + {tag}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          className="h-6"
          onClick={() => onAccept(state.tags)}
        >
          全部采纳
        </Button>
        <Button type="button" variant="outline" size="xs" className="h-6" onClick={onRegenerate}>
          换一个
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-6 text-muted-foreground hover:text-foreground"
          onClick={onDismiss}
        >
          忽略
        </Button>
      </div>
    </div>
  );
}

export type MetaPanelProps = {
  /** 桌面与 Sheet 双实例，用它保证 label/input id 唯一 */
  idPrefix: string;
  /** 当前空间 id：封面选择器按空间筛图、上传也归到这个空间 */
  spaceId?: string;
  /** 当前空间可见性：私密空间会把内部公开文章一起按住，需要向作者说明 */
  spaceVisibility?: Visibility;
  /** 已发布但对外不可达文章的分享管理入口（编辑模式才有） */
  shareHref?: string | null;
  mode: EditorMode;
  status: EditorStatus;
  meta: EditorMeta;
  tags: TagDto[];
  series: SeriesDto[];
  /** 可切换的保存空间（自己的全部空间，含私密） */
  spaces?: EditorSpace[];
  /** 当前生效的保存空间 id */
  activeSpaceId?: string;
  /** 请求切换保存空间：已发布文章由宿主弹二次确认后执行 */
  onRequestSpaceChange?: (targetSpaceId: string) => void;
  /** 重新拉取首屏数据：在「设置 · 系列管理」新建系列后，用它把新系列灌进下拉 */
  onRefreshSeries?: () => void;
  saveState: SaveState;
  slugDirty: boolean;
  wordCount: number;
  updatedAt?: string | null;
  publishedAt?: string | null;
  fieldErrors: FieldErrors;
  /** 正在执行的操作，非空时全部按钮禁用：save / publish / unpublish / visibility / delete / create */
  pending: string | null;
  onMetaChange: (patch: Partial<EditorMeta>) => void;
  onSave: () => void;
  onPublish: () => void;
  onUnpublish: () => void;
  onToggleVisibility: () => void;
  onDelete: () => void;
  /** 当前用户至少配了一个可用 LLM（内置供应商需 hasApiKey，自建可无 Key），否则不渲染 AI 按钮 */
  aiSummaryEnabled: boolean;
  aiSummary: AiSummaryState;
  onRunAiSummary: (mode: "first" | "another") => void;
  onAcceptAiSummary: (candidate: string) => void;
  onDismissAiSummary: () => void;
  /** 当前用户配了带 Key 的文生图模型，否则不渲染封面 AI 按钮 */
  aiCoverEnabled: boolean;
  aiCover: AiCoverState;
  onRunAiCover: (mode: "first" | "another") => void;
  onAcceptAiCover: (image: { id: string; url: string }) => void;
  onDismissAiCover: () => void;
  /** AI 别名 / 标签建议卡状态 */
  aiMetadata: AiMetadataState;
  /** 发起一次别名 / 标签生成；mode 为 another 时要求换角度重出，origin 决定提示显示位置 */
  onRunAiMetadata: (mode: "first" | "another", origin: "slug" | "tags") => void;
  /** 采纳 AI 建议的别名 */
  onAcceptAiSlug: (slug: string) => void;
  /** 采纳 AI 建议的标签（可只采纳其中一个） */
  onAcceptAiTags: (names: string[]) => void;
  onDismissAiMetadata: () => void;
};

function saveStateText(state: SaveState, mode: EditorMode): string {
  switch (state.phase) {
    case "saving":
      return "保存中…";
    case "saved":
      return `已保存 ${formatDateTime(state.savedAt, "HH:mm")}`;
    case "error":
      return `保存失败${state.message ? `：${state.message}` : ""}`;
    case "conflict":
      return "内容已在别处更新";
    case "dirty":
      return state.dirtyKind === "settings"
        ? "设置未保存"
        : state.dirtyKind === "content"
          ? "正文未保存"
          : "有未保存改动";
    default:
      return mode === "create" ? "尚未创建" : "已同步";
  }
}

export function MetaPanel(props: MetaPanelProps) {
  const {
    idPrefix,
    spaceId,
    spaceVisibility,
    shareHref,
    mode,
    status,
    meta,
    tags,
    series,
    spaces,
    activeSpaceId,
    onRequestSpaceChange,
    onRefreshSeries,
    saveState,
    slugDirty,
    wordCount,
    updatedAt,
    publishedAt,
    fieldErrors,
    pending,
    onMetaChange,
    onSave,
    onPublish,
    onUnpublish,
    onToggleVisibility,
    onDelete,
    aiSummaryEnabled,
    aiSummary,
    onRunAiSummary,
    onAcceptAiSummary,
    onDismissAiSummary,
    aiCoverEnabled,
    aiCover,
    onRunAiCover,
    onAcceptAiCover,
    onDismissAiCover,
    aiMetadata,
    onRunAiMetadata,
    onAcceptAiSlug,
    onAcceptAiTags,
    onDismissAiMetadata,
  } = props;

  const busy = pending !== null;
  const isDraft = status === "draft";
  const isPublished = status === "published";
  const isPrivate = meta.visibility === "private";
  const spaceIsPrivate = spaceVisibility === "private";
  /** 休眠态：文章标了公开，但所在空间是私密的，对外仍然 404 */
  const isDormantPublic = spaceIsPrivate && !isPrivate;
  const slugId = `${idPrefix}-slug`;
  const summaryId = `${idPrefix}-summary`;
  const coverId = `${idPrefix}-cover`;
  const spaceSelectId = `${idPrefix}-space`;
  const seriesId = `${idPrefix}-series`;
  const orderId = `${idPrefix}-order`;
  const tagsId = `${idPrefix}-tags`;
  const visibilityGroupId = `${idPrefix}-visibility`;

  const saveStateTone =
    saveState.phase === "error" || saveState.phase === "conflict"
      ? "text-destructive"
      : saveState.phase === "saved"
        ? "text-primary"
        : "text-muted-foreground";

  const visibilityHint = isDraft
    ? "草稿发布时会沿用这里的可见性；发布前任何人都看不到。"
    : isPrivate
      ? "私密文章匿名访问返回 404，可用分享链接单独授权。"
      : "公开文章会出现在空间、标签、系列与搜索里。";
  /** 休眠态单独走琥珀提醒：空间闸门会把公开标记按住，不说清很容易被当成已发布 */
  const dormantHint = isDraft
    ? "所在空间是私密的：这篇草稿就算标了公开，发布后访客也看不到。空间转为公开后会自动按此标记曝光。"
    : "所在空间是私密的：这篇公开文章不会出现在空间、标签、系列与搜索里，访客拿到地址也是 404。空间转为公开后会自动曝光；要现在就发给某个人，请用分享链接。";

  return (
    <div className="space-y-4">
      {/* ------------------------------- 发布 ------------------------------- */}
      <section className="rounded-xl border border-border bg-card shadow-xs space-y-3 p-4" aria-label="发布">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <SendIcon className="size-4 text-primary" aria-hidden />
          发布
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={isDraft ? "outline" : "secondary"} className="font-normal">
            {isDraft ? "草稿" : "已发布"}
          </Badge>
          <Badge
            variant={isPrivate ? "outline" : "secondary"}
            className="font-normal"
            title={isDormantPublic ? "所在空间是私密的，这篇公开文章对外仍不可达" : undefined}
          >
            {isPrivate ? "私密" : "公开"}
          </Badge>
          <span className="ml-auto font-mono text-xs text-muted-foreground">
            {wordCount.toLocaleString("zh-CN")} 字
          </span>
        </div>

        <p className={cn("text-xs", saveStateTone)}>{saveStateText(saveState, mode)}</p>

        <dl className="space-y-1 text-[0.7rem] text-muted-foreground">
          {updatedAt && (
            <div className="flex items-center justify-between gap-2">
              <dt className="inline-flex items-center gap-1">
                <CalendarClockIcon className="size-3" aria-hidden />
                最后更新
              </dt>
              <dd>{formatDateTime(updatedAt, "M月d日 HH:mm")}</dd>
            </div>
          )}
          {isPublished && publishedAt && (
            <div className="flex items-center justify-between gap-2">
              <dt>发布于</dt>
              <dd>{formatDateTime(publishedAt, "M月d日 HH:mm")}</dd>
            </div>
          )}
        </dl>

        <div className="space-y-2 border-t border-border/60 pt-3">
          <Button type="button" size="sm" className="w-full" disabled={busy} onClick={onSave}>
            {pending === "save" ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <SaveIcon className="size-3.5" aria-hidden />
            )}
            {mode === "create" ? "创建草稿" : "保存"}
            <kbd className="ml-0.5 hidden rounded border border-border bg-muted px-1 font-mono text-[0.6rem] text-muted-foreground lg:inline">
              ⌘/Ctrl+S
            </kbd>
          </Button>

          {mode === "edit" && isPublished ? (
            /* 转草稿是状态降级：不再和保存并列，改为整行次级按钮 + 二次确认 */
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button type="button" size="sm" variant="outline" className="w-full" disabled={busy}>
                  {pending === "unpublish" ? (
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Undo2Icon className="size-3.5" aria-hidden />
                  )}
                  转为草稿
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent className="glass-panel">
                <AlertDialogHeader>
                  <AlertDialogTitle className="font-serif">
                    将《{meta.title.trim() || "未命名"}》转为草稿？
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    转为草稿后访客无法再访问，已生成的分享链接会同时失效。正文与设置都会保留，可随时重新发布。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
                  {/* 不调 preventDefault：让弹窗即时收起，失败原因由 toast 和常驻错误横幅承载 */}
                  <AlertDialogAction disabled={busy} onClick={onUnpublish}>
                    转为草稿
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="w-full"
              disabled={busy}
              onClick={onPublish}
            >
              {pending === "publish" || pending === "create" ? (
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <SendIcon className="size-3.5" aria-hidden />
              )}
              {mode === "create" ? "立即发布" : "发布"}
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full"
            disabled={busy || isDraft}
            title={isDraft ? "草稿不能切换可见性，请先发布" : undefined}
            onClick={onToggleVisibility}
          >
            {pending === "visibility" ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : isPrivate ? (
              <EyeIcon className="size-3.5" aria-hidden />
            ) : (
              <EyeOffIcon className="size-3.5" aria-hidden />
            )}
            {isDraft ? "可见性（发布后可切换）" : isPrivate ? "切换为公开" : "切换为私密"}
          </Button>

          {/* 对外不可达的已发布文章才需要分享入口：私密文章、或私密空间里的公开文章 */}
          {mode === "edit" && isPublished && shareHref && (isPrivate || spaceIsPrivate) && (
            <Button asChild size="sm" variant="outline" className="w-full">
              <Link href={shareHref}>
                <Share2Icon className="size-3.5" aria-hidden />
                生成分享链接
              </Link>
            </Button>
          )}

          {mode === "edit" && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={busy}
                >
                  <Trash2Icon className="size-3.5" aria-hidden />
                  删除文章
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent className="glass-panel">
                <AlertDialogHeader>
                  <AlertDialogTitle className="font-serif">
                    删除《{meta.title.trim() || "未命名"}》？
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    正文、标签关联与分享链接会一起删除，且无法恢复。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
                  {/* 同样不调 preventDefault：否则非受控弹窗会卡在打开态，失败重试时无法退出 */}
                  <AlertDialogAction
                    className="bg-destructive text-white hover:bg-destructive/90"
                    disabled={busy}
                    onClick={() => onDelete()}
                  >
                    确认删除
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </section>

      {/* ----------------------------- 保存空间 ----------------------------- */}
      {spaces && spaces.length > 1 && (
        <section className="rounded-xl border border-border bg-card shadow-xs space-y-2 p-4" aria-label="保存空间">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
          <FolderIcon className="size-4 text-primary" aria-hidden />
          保存空间
        </h3>
          <Select
            value={activeSpaceId ?? ""}
            disabled={busy}
            onValueChange={(value) => onRequestSpaceChange?.(value)}
          >
            <SelectTrigger id={spaceSelectId} className="w-full">
              <SelectValue placeholder="选择空间" />
            </SelectTrigger>
            <SelectContent>
              {spaces.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[0.7rem] leading-relaxed text-muted-foreground">
            {mode === "edit"
              ? "换空间等于把文章迁移过去：原空间的地址失效，系列归属清空，标签按名字在新空间重建，分享链接仍可用。"
              : "选好后文章会保存到这个空间；系列与标签都按该空间取值。"}
          </p>
        </section>
      )}

      {/* ----------------------------- 文章信息 ----------------------------- */}
      <section className="rounded-xl border border-border bg-card shadow-xs space-y-3.5 p-4" aria-label="文章信息">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <FileTextIcon className="size-4 text-primary" aria-hidden />
          文章信息
        </h3>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={slugId}>URL 别名</Label>
            {aiSummaryEnabled && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-6 gap-1 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground"
                disabled={busy || (aiMetadata.phase === "loading" && aiMetadata.origin === "slug")}
                title="根据标题与正文生成英文别名与分类标签"
                onClick={() =>
                  onRunAiMetadata(aiMetadata.result ? "another" : "first", "slug")
                }
              >
                {aiMetadata.phase === "loading" && aiMetadata.origin === "slug" ? (
                  <Loader2Icon className="size-3 animate-spin" aria-hidden />
                ) : (
                  <SparklesIcon className="size-3" aria-hidden />
                )}
                用 AI 生成
              </Button>
            )}
          </div>
          <Input
            id={slugId}
            value={meta.slug}
            placeholder="留空按标题自动生成"
            disabled={busy}
            spellCheck={false}
            autoCapitalize="off"
            aria-invalid={fieldErrors.slug ? true : undefined}
            aria-describedby={`${slugId}-hint`}
            onChange={(event) => onMetaChange({ slug: event.target.value })}
          />
          <p id={`${slugId}-hint`} className="text-xs text-muted-foreground">
            {slugDirty
              ? "已修改，点「保存」后生效；发布后再改会影响旧链接"
              : "留空时保存会按标题生成（浏览器只能转写拉丁字符，纯中文标题会沿用当前别名）"}
          </p>
          {fieldErrors.slug && (
            <p className="text-xs text-destructive" role="alert">
              {fieldErrors.slug}
            </p>
          )}
          {aiMetadata.result && (
            <SlugSuggestionCard
              state={aiMetadata.result}
              onAccept={onAcceptAiSlug}
              onRegenerate={() => onRunAiMetadata("another", "slug")}
              onDismiss={onDismissAiMetadata}
            />
          )}
          {aiMetadata.phase === "error" && aiMetadata.origin === "slug" && (
            <p className="text-xs text-destructive" role="alert">
              {aiMetadata.message}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor={summaryId}>摘要</Label>
            <div className="flex items-center gap-2">
              {aiSummaryEnabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="h-6 gap-1 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground"
                  disabled={busy || aiSummary.phase === "loading"}
                  title={
                    aiSummary.phase === "ready"
                      ? "对上一版不满意，换角度重写"
                      : "基于当前正文写一段 60-120 字的中文摘要"
                  }
                  onClick={() =>
                    onRunAiSummary(aiSummary.phase === "ready" ? "another" : "first")
                  }
                >
                  {aiSummary.phase === "loading" ? (
                    <Loader2Icon className="size-3 animate-spin" aria-hidden />
                  ) : (
                    <SparklesIcon className="size-3" aria-hidden />
                  )}
                  用 AI 生成
                </Button>
              )}
              <span className="font-mono text-[0.65rem] text-muted-foreground">
                {meta.summary.length}/500
              </span>
            </div>
          </div>
          <Textarea
            id={summaryId}
            value={meta.summary}
            rows={3}
            maxLength={500}
            placeholder="一两句话说明这篇写什么（可选）"
            disabled={busy || aiSummary.phase === "loading"}
            aria-invalid={fieldErrors.summary ? true : undefined}
            onChange={(event) => onMetaChange({ summary: event.target.value })}
          />
          {aiSummaryEnabled && aiSummary.phase !== "idle" && (
            <SummarySuggestionCard
              state={aiSummary}
              onAccept={onAcceptAiSummary}
              onRegenerate={() => onRunAiSummary("another")}
              onRetry={() => onRunAiSummary("first")}
              onDismiss={onDismissAiSummary}
            />
          )}
          {fieldErrors.summary && (
            <p className="text-xs text-destructive" role="alert">
              {fieldErrors.summary}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label id={coverId}>封面</Label>
            {aiCoverEnabled && (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto px-0 text-xs"
                disabled={busy || aiCover.phase === "loading"}
                title="根据标题与摘要生成封面插画，每次消耗一次生图额度（约 0.03 元起）"
                onClick={() => onRunAiCover(aiCover.phase === "ready" ? "another" : "first")}
              >
                {aiCover.phase === "loading" ? (
                  <Loader2Icon className="size-3 animate-spin" aria-hidden />
                ) : (
                  <SparklesIcon className="size-3" aria-hidden />
                )}
                用 AI 生成
              </Button>
            )}
          </div>
          <CoverPicker
            spaceId={spaceId}
            value={meta.cover}
            onChange={(next) => onMetaChange({ cover: next })}
            disabled={busy}
            labelId={coverId}
          />
          {aiCoverEnabled && aiCover.phase !== "idle" && (
            <CoverSuggestionCard
              state={aiCover}
              onAccept={onAcceptAiCover}
              onRegenerate={() => onRunAiCover("another")}
              onRetry={() => onRunAiCover("first")}
              onDismiss={onDismissAiCover}
            />
          )}
        </div>
      </section>

      {/* -------------------------- 分类与可见性 -------------------------- */}
      <section className="rounded-xl border border-border bg-card shadow-xs space-y-3.5 p-4" aria-label="分类与可见性">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <TagsIcon className="size-4 text-primary" aria-hidden />
          分类与可见性
        </h3>

        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={seriesId}>系列</Label>
              {onRefreshSeries && (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto px-0 text-xs text-muted-foreground hover:text-foreground"
                  disabled={busy}
                  onClick={onRefreshSeries}
                >
                  刷新列表
                </Button>
              )}
            </div>
            <Select
              value={meta.seriesId ?? NO_SERIES}
              disabled={busy}
              onValueChange={(value) =>
                onMetaChange({ seriesId: value === NO_SERIES ? null : value })
              }
            >
              <SelectTrigger id={seriesId} className="w-full">
                <SelectValue placeholder="不属于系列" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_SERIES}>不属于系列</SelectItem>
                {series.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {series.length === 0 ? "这个空间还没有系列，" : "需要新的系列？"}
              <Link
                href="/settings/series"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-4 hover:text-foreground"
              >
                去系列管理新建
              </Link>
              ，回来点「刷新列表」即可选到。
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={orderId}>序号</Label>
            <Input
              id={orderId}
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={meta.seriesOrder}
              placeholder="—"
              disabled={busy || !meta.seriesId}
              aria-invalid={fieldErrors.seriesOrder ? true : undefined}
              onChange={(event) => onMetaChange({ seriesOrder: event.target.value })}
            />
          </div>
        </div>
        {fieldErrors.seriesOrder && (
          <p className="text-xs text-destructive" role="alert">
            {fieldErrors.seriesOrder}
          </p>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={tagsId}>标签</Label>
            {aiSummaryEnabled && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-6 gap-1 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground"
                disabled={busy || (aiMetadata.phase === "loading" && aiMetadata.origin === "tags")}
                title="根据标题与正文生成分类标签"
                onClick={() =>
                  onRunAiMetadata(aiMetadata.result ? "another" : "first", "tags")
                }
              >
                {aiMetadata.phase === "loading" && aiMetadata.origin === "tags" ? (
                  <Loader2Icon className="size-3 animate-spin" aria-hidden />
                ) : (
                  <SparklesIcon className="size-3" aria-hidden />
                )}
                用 AI 生成
              </Button>
            )}
          </div>
          <TagInput
            id={tagsId}
            value={meta.tagNames}
            suggestions={tags}
            disabled={busy}
            error={fieldErrors.tagNames}
            onChange={(tagNames) => onMetaChange({ tagNames })}
          />
          {aiMetadata.result && (
            <TagSuggestionCard
              state={aiMetadata.result}
              onAccept={onAcceptAiTags}
              onRegenerate={() => onRunAiMetadata("another", "tags")}
              onDismiss={onDismissAiMetadata}
            />
          )}
          {aiMetadata.phase === "error" && aiMetadata.origin === "tags" && (
            <p className="text-xs text-destructive" role="alert">
              {aiMetadata.message}
            </p>
          )}
        </div>

        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">可见性</legend>
          <div
            id={visibilityGroupId}
            role="group"
            aria-label="文章可见性"
            className="grid grid-cols-2 gap-1.5"
          >
            {(
              [
                { value: "public", label: "公开", hint: spaceIsPrivate ? "空间公开后可见" : "访客可见" },
                { value: "private", label: "私密", hint: "仅自己可见" },
              ] as const
            ).map((option) => {
              const active = meta.visibility === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  disabled={busy}
                  onClick={() => onMetaChange({ visibility: option.value })}
                  className={cn(
                    "rounded-lg border px-2 py-1.5 text-left transition-colors",
                    "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                    active
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
                    "disabled:pointer-events-none disabled:opacity-60",
                  )}
                >
                  <span className="block text-xs font-medium">{option.label}</span>
                  <span className="block text-[0.65rem] text-muted-foreground">
                    {option.hint}
                  </span>
                </button>
              );
            })}
          </div>
          {isDormantPublic ? (
            <p className="flex items-start gap-1.5 text-[0.7rem] leading-relaxed text-amber-700 dark:text-amber-300">
              <LockIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
              {dormantHint}
            </p>
          ) : (
            <p className="text-[0.7rem] leading-relaxed text-muted-foreground">
              {visibilityHint}
            </p>
          )}
        </fieldset>
      </section>

      {fieldErrors._form && (
        <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {fieldErrors._form}
        </p>
      )}
    </div>
  );
}
