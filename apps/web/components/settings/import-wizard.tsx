"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  FileTextIcon,
  FolderPlusIcon,
  Loader2Icon,
  RotateCcwIcon,
  UploadIcon,
  XCircleIcon,
} from "lucide-react";
import { toast } from "sonner";

import { EmptyState } from "@/components/post/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toErrorMessage } from "@/lib/api/client";
import {
  IMPORT_ACCEPT,
  IMPORT_MAX_FILES,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_TOTAL_BYTES,
  commitImportInBatches,
  previewImport,
} from "@/lib/api/import";
import { cn } from "@/lib/utils";
import type { ImportBatchProgress, ImportBatchResult } from "@/lib/api/import";
import type { ImportPreviewItem, SpaceDto } from "@maple/shared";

const STEPS = [
  { step: 1 as const, label: "选择空间与文件" },
  { step: 2 as const, label: "预览与勾选" },
  { step: 3 as const, label: "导入结果" },
];

type Step = 1 | 2 | 3;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isMarkdownFile(file: File): boolean {
  return /\.(md|markdown)$/i.test(file.name);
}

type ImportWizardProps = {
  spaces: SpaceDto[];
};

/**
 * Markdown 导入向导：选择空间与文件 → 预览勾选 → 结果。
 *
 * - 预览由 API 解析 frontmatter 并判重，重复项不可勾选；
 * - 提交只发送勾选中的完整预览项；导入结果为草稿 + 私有；
 * - commit 可重复执行，重复项在服务端计 skipped。
 */
export function ImportWizard({ spaces }: ImportWizardProps) {
  const id = React.useId();
  const inputRef = React.useRef<HTMLInputElement>(null);

  const [step, setStep] = React.useState<Step>(1);
  const [spaceId, setSpaceId] = React.useState<string>("");
  const [files, setFiles] = React.useState<File[]>([]);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const [previewItems, setPreviewItems] = React.useState<ImportPreviewItem[]>([]);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [previewing, setPreviewing] = React.useState(false);
  const [committing, setCommitting] = React.useState(false);
  const [commitProgress, setCommitProgress] = React.useState<ImportBatchProgress | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ImportBatchResult | null>(null);

  const spaceName = spaces.find((space) => space.id === spaceId)?.name ?? "";
  const duplicates = previewItems.filter((item) => item.conflict === "duplicate");
  const importable = previewItems.filter((item) => item.conflict === "none");
  const selectedItems = importable.filter((item) => selected.has(item.tempId));

  function addFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const next = [...files];
    const rejected: string[] = [];
    // 服务端整批 8MB 上限：预览阶段就会拒绝，提前在选文件时拦住
    let totalBytes = next.reduce((sum, file) => sum + file.size, 0);

    for (const file of incoming) {
      if (next.length >= IMPORT_MAX_FILES) {
        rejected.push(`${file.name}：超过单次 ${IMPORT_MAX_FILES} 份限制`);
        continue;
      }
      if (!isMarkdownFile(file)) {
        rejected.push(`${file.name}：仅支持 .md / .markdown`);
        continue;
      }
      if (file.size > IMPORT_MAX_FILE_BYTES) {
        rejected.push(`${file.name}：${formatBytes(file.size)}，超过单文件 1MB`);
        continue;
      }
      if (next.some((entry) => entry.name === file.name && entry.size === file.size)) {
        continue;
      }
      if (totalBytes + file.size > IMPORT_MAX_TOTAL_BYTES) {
        rejected.push(`${file.name}：超过整批 8MB 上限，请分批导入`);
        continue;
      }
      next.push(file);
      totalBytes += file.size;
    }

    setFiles(next);
    setFileError(rejected.length > 0 ? rejected.join("；") : null);
    if (next.length > 0) setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  function removeFile(target: File) {
    setFiles((prev) => prev.filter((file) => file !== target));
  }

  async function handlePreview() {
    if (!spaceId) {
      setError("请先选择目标空间");
      return;
    }
    if (files.length === 0) {
      setError("请至少选择一个 Markdown 文件");
      return;
    }

    setPreviewing(true);
    setError(null);
    try {
      const preview = await previewImport(spaceId, files);
      setPreviewItems(preview.items);
      setSelected(
        new Set(
          preview.items.filter((item) => item.conflict === "none").map((item) => item.tempId),
        ),
      );
      setStep(2);
      if (preview.items.length === 0) {
        toast.message("没有解析出可导入的文章", {
          description: "请检查文件是否包含有效内容或 frontmatter。",
        });
      }
    } catch (err) {
      const message = toErrorMessage(err, "解析失败，请检查文件后重试");
      setError(message);
      toast.error(message);
    } finally {
      setPreviewing(false);
    }
  }

  function toggle(tempId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) next.delete(tempId);
      else next.add(tempId);
      return next;
    });
  }

  function selectAll() {
    setSelected(new Set(importable.map((item) => item.tempId)));
  }

  function clearAll() {
    setSelected(new Set());
  }

  async function handleCommit() {
    if (selectedItems.length === 0) return;

    setCommitting(true);
    setError(null);
    setCommitProgress({ done: 0, total: selectedItems.length, batches: 0 });
    try {
      // 超过单批约 8MB（或正文 8M 字符）时自动分批：避免撞 413 / 12MB body 限制
      const commitResult = await commitImportInBatches(spaceId, selectedItems, setCommitProgress);
      setResult(commitResult);
      setStep(3);
      toast.success(
        commitResult.batches > 1
          ? `导入完成：新增 ${commitResult.created} 篇（分 ${commitResult.batches} 批提交）`
          : `导入完成：新增 ${commitResult.created} 篇`,
      );
    } catch (err) {
      const message = toErrorMessage(err, "导入失败，请稍后重试");
      setError(message);
      toast.error(message);
    } finally {
      setCommitting(false);
      setCommitProgress(null);
    }
  }

  function reset(keepSpace = true) {
    setStep(1);
    setFiles([]);
    setPreviewItems([]);
    setSelected(new Set());
    setResult(null);
    setError(null);
    setFileError(null);
    if (!keepSpace) setSpaceId("");
  }

  if (spaces.length === 0) {
    return (
      <div className="glass-panel p-5 sm:p-6">
        <EmptyState
          icon={<FolderPlusIcon className="size-5" />}
          title="还没有可导入的空间"
          description="导入的文章必须归属一个空间，先创建一个空间再回来导入。"
          action={
            <Button asChild variant="outline" className="rounded-full">
              <Link href="/settings/spaces">
                <FolderPlusIcon aria-hidden />
                去创建空间
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 步骤条：与设置导航共用 .glass-bar-inline + .bar-pill，两处条子看起来是同一件东西 */}
      <ol
        className="glass-bar-inline flex items-center gap-1 overflow-x-auto p-1.5"
        aria-label="导入步骤"
      >
        {STEPS.map((item, index) => {
          const active = step === item.step;
          const done = step > item.step;
          return (
            <li key={item.step} className="flex flex-1 shrink-0 items-center gap-1.5">
              <span
                aria-current={active ? "step" : undefined}
                data-active={active || undefined}
                className={cn(
                  "bar-pill text-xs sm:text-sm",
                  done && !active && "text-foreground",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full font-mono text-[0.65rem] leading-none",
                    active
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : done
                        ? "bg-primary/15 text-primary"
                        : "bg-foreground/10 text-muted-foreground",
                  )}
                >
                  {done ? <CheckIcon className="size-3" aria-hidden /> : item.step}
                </span>
                {item.label}
              </span>
              {index < STEPS.length - 1 && (
                /* 已走过的连接线用主题色，没走的那段只是弱线：不看图例也能知道推进到哪一步 */
                <span
                  aria-hidden
                  className={cn(
                    "h-0.5 min-w-4 flex-1 rounded-full",
                    step > item.step ? "bg-primary/40" : "bg-foreground/10",
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>

      {/* 第一步 */}
      {step === 1 && (
        <section className="glass-panel space-y-5 p-5 sm:p-6" aria-labelledby={`${id}-step1`}>
          <div>
            <h2 id={`${id}-step1`} className="font-serif text-lg font-medium tracking-tight">
              选择空间与文件
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              支持 .md / .markdown（含 frontmatter），单次最多 {IMPORT_MAX_FILES} 份、
              单文件 1MB、整批 8MB。
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-space`}>目标空间</Label>
            <Select value={spaceId} onValueChange={setSpaceId} disabled={previewing}>
              <SelectTrigger id={`${id}-space`} className="w-full sm:max-w-xs" aria-label="目标空间">
                <SelectValue placeholder="选择要导入到的空间" />
              </SelectTrigger>
              <SelectContent>
                {spaces.map((space) => (
                  <SelectItem key={space.id} value={space.id}>
                    {space.name}
                    <span className="font-mono text-[0.65rem] text-muted-foreground">
                      /{space.slug}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${id}-files`}>Markdown 文件</Label>
            <div className="rounded-[var(--radius-lg)] border border-dashed border-border/80 bg-card/40 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  onClick={() => inputRef.current?.click()}
                  disabled={previewing || files.length >= IMPORT_MAX_FILES}
                >
                  <UploadIcon aria-hidden />
                  选择文件
                </Button>
                <span className="text-xs text-muted-foreground">
                  已选 {files.length} / {IMPORT_MAX_FILES}
                </span>
                <input
                  id={`${id}-files`}
                  ref={inputRef}
                  type="file"
                  multiple
                  accept={IMPORT_ACCEPT}
                  className="sr-only"
                  onChange={(event) => {
                    if (event.target.files?.length) addFiles(event.target.files);
                  }}
                />
              </div>

              {files.length === 0 ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  还没有选择文件。frontmatter 中的 title / date / tags / series 会被解析。
                </p>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {files.map((file) => (
                    <li
                      key={`${file.name}-${file.size}`}
                      className="flex items-center gap-2 rounded-[var(--radius-md)] border border-border/60 bg-background/40 px-2.5 py-1.5"
                    >
                      <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-xs">{file.name}</span>
                      <span className="shrink-0 font-mono text-[0.65rem] text-muted-foreground">
                        {formatBytes(file.size)}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => removeFile(file)}
                        disabled={previewing}
                        title="移除文件"
                      >
                        <XCircleIcon aria-hidden />
                        <span className="sr-only">移除 {file.name}</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {fileError && (
              <p role="alert" className="flex items-start gap-1.5 text-xs leading-relaxed text-destructive">
                <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {fileError}
              </p>
            )}
          </div>

          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              {error}
            </p>
          )}

          <div className="flex justify-end border-t border-border/60 pt-4">
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              onClick={() => void handlePreview()}
              disabled={previewing || files.length === 0 || !spaceId}
            >
              {previewing ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
              {previewing ? "解析中…" : "下一步：解析预览"}
              {!previewing && <ArrowRightIcon aria-hidden />}
            </Button>
          </div>
        </section>
      )}

      {/* 第二步 */}
      {step === 2 && (
        <section className="glass-panel space-y-4 p-5 sm:p-6" aria-labelledby={`${id}-step2`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 id={`${id}-step2`} className="font-serif text-lg font-medium tracking-tight">
                预览与勾选
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                导入到「{spaceName}」，文章将以草稿 + 私有状态创建，可稍后编辑发布。
              </p>
            </div>
            <Badge variant="secondary" className="font-mono">
              已选 {selectedItems.length} / {importable.length}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="xs" onClick={selectAll}>
              全选可导入项
            </Button>
            <Button type="button" variant="ghost" size="xs" onClick={clearAll}>
              反选（清空）
            </Button>
            {duplicates.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {duplicates.length} 份与已有文章重复，默认不导入
              </span>
            )}
          </div>

          {previewItems.length === 0 ? (
            <EmptyState
              compact
              icon={<FileTextIcon className="size-4" />}
              title="没有解析出内容"
              description="文件为空或缺少有效正文，返回上一步换文件试试。"
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border/70">
              {/* min-w 取 720：容器比它宽时表格由 w-full 撑满（设置页统一 max-w-4xl，内容宽约 848px），
                  各列靠 max-w + truncate 收缩；只有窄屏才需要上面的横向滚动。 */}
              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                <thead className="bg-muted/50 font-mono text-[0.65rem] tracking-wide text-muted-foreground uppercase">
                  <tr>
                    <th scope="col" className="w-10 px-3 py-2">
                      <span className="sr-only">选择</span>
                    </th>
                    <th scope="col" className="px-3 py-2">文件</th>
                    <th scope="col" className="px-3 py-2">标题</th>
                    <th scope="col" className="px-3 py-2">日期</th>
                    <th scope="col" className="px-3 py-2">标签</th>
                    <th scope="col" className="px-3 py-2">系列</th>
                    <th scope="col" className="px-3 py-2">slug</th>
                    <th scope="col" className="px-3 py-2">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {previewItems.map((item) => {
                    const duplicate = item.conflict === "duplicate";
                    const checked = selected.has(item.tempId);
                    return (
                      <tr
                        key={item.tempId}
                        className={cn(
                          "border-t border-border/60 align-top",
                          duplicate ? "bg-destructive/[0.03]" : "hover:bg-muted/30",
                        )}
                      >
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            checked={checked}
                            disabled={duplicate || committing}
                            onChange={() => toggle(item.tempId)}
                            aria-label={`导入 ${item.title}`}
                          />
                        </td>
                        <td className="max-w-[180px] px-3 py-2">
                          <span className="block truncate font-mono text-[0.7rem]" title={item.fileName}>
                            {item.fileName}
                          </span>
                        </td>
                        <td className="max-w-[220px] px-3 py-2">
                          <span className="block truncate font-medium" title={item.title}>
                            {item.title}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[0.7rem] whitespace-nowrap">
                          {item.date ?? "—"}
                        </td>
                        <td className="max-w-[160px] px-3 py-2">
                          {item.tags.length > 0 ? (
                            <span className="flex flex-wrap gap-1">
                              {item.tags.map((tag) => (
                                <Badge key={tag} variant="outline" className="text-[0.65rem]">
                                  {tag}
                                </Badge>
                              ))}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-3 py-2">{item.series ?? "—"}</td>
                        <td className="max-w-[160px] px-3 py-2">
                          <span className="block truncate font-mono text-[0.7rem]">{item.slug}</span>
                        </td>
                        <td className="px-3 py-2">
                          {duplicate ? (
                            <span className="inline-flex flex-col gap-1">
                              <Badge variant="destructive">重复</Badge>
                              {item.reason && (
                                <span className="text-[0.65rem] leading-relaxed text-destructive/90">
                                  {item.reason}
                                </span>
                              )}
                            </span>
                          ) : (
                            <Badge variant="secondary">可导入</Badge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => setStep(1)}
              disabled={committing}
            >
              <ArrowLeftIcon aria-hidden />
              上一步
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              onClick={() => void handleCommit()}
              disabled={committing || selectedItems.length === 0}
            >
              {committing ? <Loader2Icon className="animate-spin" aria-hidden /> : <UploadIcon aria-hidden />}
              {committing
                ? commitProgress && commitProgress.batches > 1
                  ? `导入中… ${commitProgress.done}/${commitProgress.total}（分 ${commitProgress.batches} 批）`
                  : `导入中… ${commitProgress?.done ?? 0}/${commitProgress?.total ?? selectedItems.length}`
                : `开始导入（${selectedItems.length}）`}
            </Button>
          </div>
        </section>
      )}

      {/* 第三步 */}
      {step === 3 && result && (
        <section className="glass-panel space-y-4 p-5 sm:p-6" aria-labelledby={`${id}-step3`}>
          <div>
            <h2
              id={`${id}-step3`}
              className="flex items-center gap-2 font-serif text-lg font-medium tracking-tight"
            >
              <CheckCircle2Icon className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
              导入完成
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              目标空间「{spaceName}」，导入的文章为草稿 + 私有，可在空间文章列表中继续编辑。
            </p>
            {result.batches > 1 && (
              <p className="mt-1 text-xs text-muted-foreground">
                内容较大，已自动分 {result.batches} 批提交（每批控制在 8MB 内），结果已汇总如下。
              </p>
            )}
          </div>

          <dl className="grid grid-cols-3 gap-3">
            <div className="rounded-[var(--radius-lg)] border border-border/70 bg-card/40 p-3 text-center">
              <dt className="text-xs text-muted-foreground">新增</dt>
              <dd className="mt-1 font-serif text-2xl font-semibold text-emerald-700 dark:text-emerald-300">
                {result.created}
              </dd>
            </div>
            <div className="rounded-[var(--radius-lg)] border border-border/70 bg-card/40 p-3 text-center">
              <dt className="text-xs text-muted-foreground">跳过（重复）</dt>
              <dd className="mt-1 font-serif text-2xl font-semibold">{result.skipped}</dd>
            </div>
            <div className="rounded-[var(--radius-lg)] border border-border/70 bg-card/40 p-3 text-center">
              <dt className="text-xs text-muted-foreground">失败</dt>
              <dd className="mt-1 font-serif text-2xl font-semibold text-destructive">
                {result.failed.length}
              </dd>
            </div>
          </dl>

          {result.failed.length > 0 && (
            <div className="rounded-[var(--radius-lg)] border border-destructive/30 bg-destructive/5 p-3">
              <p className="text-xs font-medium text-destructive">失败明细</p>
              <ul className="mt-2 space-y-1">
                {result.failed.map((item) => (
                  <li key={`${item.fileName}-${item.reason}`} className="text-xs leading-relaxed text-destructive">
                    <span className="font-mono">{item.fileName}</span>：{item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
            <Button asChild variant="ghost" size="sm" className="rounded-full">
              <Link href="/settings/spaces">管理空间</Link>
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              onClick={() => reset(true)}
            >
              <RotateCcwIcon aria-hidden />
              继续导入
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
