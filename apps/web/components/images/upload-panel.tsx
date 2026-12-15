"use client";

import * as React from "react";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CloudUploadIcon,
  FolderOpenIcon,
  Loader2Icon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  IMAGE_ACCEPT,
  IMAGE_MAX_FILES,
  IMAGE_MAX_FILE_BYTES,
  uploadImage,
} from "@/lib/api/images";
import { toErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import type { ImageDto, SpaceDto } from "@maple/shared";

type QueueStatus = "pending" | "uploading" | "done" | "failed";

type QueueItem = {
  id: string;
  file: File;
  status: QueueStatus;
  /** 0-100，仅 uploading / done 有意义 */
  progress: number;
  error?: string;
};

type UploadPanelProps = {
  spaces: SpaceDto[];
  /** 当前筛选对应的目标空间；null 表示未归类 */
  defaultSpaceId?: string | null;
  /** 上传成功后回调（携带本次新落库的图片） */
  onUploaded: (images: ImageDto[]) => void;
};

const ACCEPT_MIME = new Set(IMAGE_ACCEPT.split(","));

const ACCEPT_EXT = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"];

const UNASSIGNED = "__unassigned__";

let seq = 0;
function nextId(): string {
  seq += 1;
  return `upload-${Date.now()}-${seq}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function looksLikeImage(file: File): boolean {
  if (file.type && ACCEPT_MIME.has(file.type)) return true;
  const lower = file.name.toLowerCase();
  return ACCEPT_EXT.some((ext) => lower.endsWith(ext));
}

/**
 * 批量上传面板。
 *
 * - 拖拽或点击选择，多文件；前端先做 MIME / 单文件 10MB / 单次 20 张预检；
 * - 串行逐张上传（XHR），展示每张的进度与失败原因，同时给出总体进度；
 * - 全部结束后刷新列表；部分失败时保留失败项可单独重试。
 */
export function UploadPanel({ spaces, defaultSpaceId = null, onUploaded }: UploadPanelProps) {
  const inputId = React.useId();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const [items, setItems] = React.useState<QueueItem[]>([]);
  const [dragActive, setDragActive] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [spaceId, setSpaceId] = React.useState<string>(defaultSpaceId ?? UNASSIGNED);
  const spaceRef = React.useRef<string>(defaultSpaceId ?? UNASSIGNED);

  // 跟随外层筛选变化（用户切空间筛选后，上传默认落到同一空间）
  React.useEffect(() => {
    const next = defaultSpaceId ?? UNASSIGNED;
    spaceRef.current = next;
    setSpaceId(next);
  }, [defaultSpaceId]);

  React.useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const pendingCount = items.filter((item) => item.status === "pending").length;
  const failed = items.filter((item) => item.status === "failed");
  const done = items.filter((item) => item.status === "done");

  const counted = items.filter((item) => item.status !== "failed");
  const overall = counted.length
    ? Math.round(
        counted.reduce(
          (sum, item) => sum + (item.status === "done" ? 100 : item.progress),
          0,
        ) / counted.length,
      )
    : 0;

  function patch(id: string, next: Partial<QueueItem>) {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...next } : item)));
  }

  function addFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const accepted: QueueItem[] = [];
    const rejected: QueueItem[] = [];
    const overflow = files.length - IMAGE_MAX_FILES;

    files.slice(0, IMAGE_MAX_FILES).forEach((file) => {
      if (!looksLikeImage(file)) {
        rejected.push({
          id: nextId(),
          file,
          status: "failed",
          progress: 0,
          error: "不支持的格式，仅支持 jpeg / png / webp / gif / avif",
        });
        return;
      }
      if (file.size > IMAGE_MAX_FILE_BYTES) {
        rejected.push({
          id: nextId(),
          file,
          status: "failed",
          progress: 0,
          error: `文件 ${formatBytes(file.size)}，超过单文件 10MB 限制`,
        });
        return;
      }
      accepted.push({ id: nextId(), file, status: "pending", progress: 0 });
    });

    if (overflow > 0) {
      toast.message(`单次最多上传 ${IMAGE_MAX_FILES} 张`, {
        description: `已忽略超出的 ${overflow} 个文件，请分批上传。`,
      });
    }
    if (rejected.length > 0) {
      toast.error(`${rejected.length} 个文件未通过校验`, {
        description: rejected[0]?.error,
      });
    }

    const queued = [...accepted, ...rejected];
    if (queued.length === 0) return;

    setItems((prev) => [...prev, ...queued]);
    const uploadable = accepted;
    if (uploadable.length > 0) {
      void runUpload(uploadable);
    }
    if (inputRef.current) inputRef.current.value = "";
  }

  async function runUpload(targets: QueueItem[]) {
    if (busy) return;
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const created: ImageDto[] = [];
    const targetSpace = spaceRef.current === UNASSIGNED ? null : spaceRef.current;

    for (const target of targets) {
      if (controller.signal.aborted) break;
      patch(target.id, { status: "uploading", progress: 0, error: undefined });
      try {
        const image = await uploadImage(target.file, {
          spaceId: targetSpace,
          signal: controller.signal,
          onProgress: (percent) => patch(target.id, { progress: percent }),
        });
        created.push(image);
        patch(target.id, { status: "done", progress: 100 });
      } catch (error) {
        if (controller.signal.aborted) break;
        patch(target.id, {
          status: "failed",
          progress: 0,
          error: toErrorMessage(error, "上传失败"),
        });
      }
    }

    abortRef.current = null;
    setBusy(false);

    if (created.length > 0) {
      toast.success(`成功上传 ${created.length} 张图片`);
      // 移除已完成项，保留失败项供重试
      setItems((prev) => prev.filter((item) => item.status !== "done"));
      onUploaded(created);
    }

    const failedNow = targets.length - created.length;
    if (failedNow > 0 && !controller.signal.aborted) {
      toast.error(`${failedNow} 张上传失败`, { description: "可在列表中单独重试。" });
    }
  }

  function retry(id: string) {
    const target = items.find((item) => item.id === id);
    if (!target || busy) return;
    void runUpload([target]);
  }

  function retryAllFailed() {
    if (busy || failed.length === 0) return;
    void runUpload(failed);
  }

  function handleDrop(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragActive(false);
    if (event.dataTransfer.files?.length) addFiles(event.dataTransfer.files);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      inputRef.current?.click();
    }
  }

  const currentSpaceName =
    spaceId === UNASSIGNED
      ? "未归类"
      : (spaces.find((space) => space.id === spaceId)?.name ?? "未归类");

  return (
    <section
      id="upload-panel"
      aria-labelledby="upload-heading"
      className="glass-panel scroll-mt-24 p-4 sm:p-5"
    >
      <div>
        <h2 id="upload-heading" className="font-serif text-base font-medium tracking-tight">
          批量上传
        </h2>
        <p className="mt-1 font-mono text-[0.7rem] text-muted-foreground">
          单文件 ≤ 10MB · 单次最多 {IMAGE_MAX_FILES} 张 · jpeg / png / webp / gif / avif
        </p>
      </div>

      {/*
        上传目标空间单独成一条并高亮：之前挤在标题右侧的小下拉里，默认还落在未归类，
        用户经常传完才发现图片进了「未归类」——目标空间必须一眼看到、一眼能改。
      */}
      <div
        className={cn(
          "mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-[var(--radius-lg)] border px-3 py-2",
          spaceId === UNASSIGNED
            ? "border-amber-500/40 bg-amber-500/10"
            : "border-primary/25 bg-primary/5",
        )}
      >
        <FolderOpenIcon
          className={cn(
            "size-4 shrink-0",
            spaceId === UNASSIGNED ? "text-amber-600 dark:text-amber-400" : "text-primary",
          )}
          aria-hidden
        />
        <span className="text-sm font-medium">上传到</span>
        <Select
          value={spaceId}
          onValueChange={(value) => {
            spaceRef.current = value;
            setSpaceId(value);
          }}
          disabled={busy}
        >
          <SelectTrigger
            size="sm"
            className={cn(
              "min-w-36 max-w-56 bg-background/70 font-medium",
              spaceId === UNASSIGNED && "border-amber-500/50",
            )}
            aria-label="上传目标空间"
          >
            <SelectValue placeholder="未归类" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNASSIGNED}>未归类</SelectItem>
            {spaces.map((space) => (
              <SelectItem key={space.id} value={space.id}>
                {space.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {spaceId === UNASSIGNED ? (
          <span className="text-xs text-amber-700 dark:text-amber-300">
            未选空间，图片会落进「未归类」
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">
            下面的拖拽或选文件都会归入这个空间
          </span>
        )}
      </div>

      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        onKeyDown={handleKeyDown}
        role="button"
        tabIndex={0}
        aria-disabled={busy}
        className={cn(
          "mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-dashed px-4 py-8 text-center transition-colors",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
          dragActive
            ? "border-primary/60 bg-primary/5"
            : "border-border/80 bg-card/40 hover:border-primary/40 hover:bg-card/60",
          busy && "pointer-events-none opacity-60",
        )}
      >
        <span
          aria-hidden
          className="grid size-10 place-items-center rounded-full bg-accent text-accent-foreground"
        >
          <CloudUploadIcon className="size-5" />
        </span>
        <span className="text-sm font-medium">拖拽图片到这里，或点击选择文件</span>
        <span className="text-xs text-muted-foreground">
          将归入「{currentSpaceName}」，可多选；上传后自动生成缩略图
        </span>
        <input
          id={inputId}
          ref={inputRef}
          type="file"
          accept={IMAGE_ACCEPT}
          multiple
          className="sr-only"
          onChange={(event) => {
            if (event.target.files?.length) addFiles(event.target.files);
          }}
        />
      </label>

      {(items.length > 0 || busy) && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>
                {done.length} 完成 · {failed.length} 失败 · {pendingCount} 待上传
              </span>
              {busy && <Badge variant="secondary">上传中 {overall}%</Badge>}
            </div>
            <div className="flex items-center gap-2">
              {failed.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={retryAllFailed}
                  disabled={busy}
                >
                  <RotateCcwIcon aria-hidden />
                  重试失败项
                </Button>
              )}
              {!busy && (
                <Button type="button" variant="ghost" size="xs" onClick={() => setItems([])}>
                  <Trash2Icon aria-hidden />
                  清空列表
                </Button>
              )}
            </div>
          </div>

          <div
            aria-hidden
            className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-200"
              style={{ width: `${overall}%` }}
            />
          </div>
          <p className="sr-only" aria-live="polite">
            总体进度 {overall}%
          </p>

          <ul className="space-y-2">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-3 rounded-[var(--radius-md)] border border-border/70 bg-card/50 px-3 py-2"
              >
                <span aria-hidden className="mt-0.5 shrink-0">
                  {item.status === "done" && (
                    <CheckCircle2Icon className="size-4 text-emerald-600 dark:text-emerald-400" />
                  )}
                  {item.status === "uploading" && (
                    <Loader2Icon className="size-4 animate-spin text-primary" />
                  )}
                  {item.status === "pending" && (
                    <CloudUploadIcon className="size-4 text-muted-foreground" />
                  )}
                  {item.status === "failed" && (
                    <AlertCircleIcon className="size-4 text-destructive" />
                  )}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-xs font-medium">{item.file.name}</p>
                    <span className="shrink-0 font-mono text-[0.65rem] text-muted-foreground">
                      {formatBytes(item.file.size)}
                    </span>
                  </div>

                  {item.status === "failed" ? (
                    <p className="mt-0.5 text-xs leading-relaxed text-destructive">
                      {item.error ?? "上传失败"}
                    </p>
                  ) : (
                    <div className="mt-1 flex items-center gap-2">
                      <div
                        aria-hidden
                        className="h-1 flex-1 overflow-hidden rounded-full bg-muted"
                      >
                        <div
                          className={cn(
                            "h-full rounded-full transition-[width] duration-200",
                            item.status === "done" ? "bg-emerald-500" : "bg-primary",
                          )}
                          style={{
                            width: `${item.status === "done" ? 100 : item.progress}%`,
                          }}
                        />
                      </div>
                      <span className="w-8 shrink-0 text-right font-mono text-[0.65rem] text-muted-foreground">
                        {item.status === "done" ? "完成" : `${item.progress}%`}
                      </span>
                    </div>
                  )}
                </div>

                {item.status === "failed" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => retry(item.id)}
                    disabled={busy}
                    title="重试"
                  >
                    <RotateCcwIcon aria-hidden />
                    <span className="sr-only">重试 {item.file.name}</span>
                  </Button>
                )}
                {(item.status === "pending" || item.status === "failed") && !busy && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      setItems((prev) => prev.filter((entry) => entry.id !== item.id))
                    }
                    title="移除"
                  >
                    <XIcon aria-hidden />
                    <span className="sr-only">移除 {item.file.name}</span>
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
