"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeftIcon, FilesIcon, InfoIcon, PencilIcon } from "lucide-react";
import { toast } from "sonner";

import { StatusBadge, VersionBadge } from "../asset-meta";
import { CodeEditor } from "./code-editor";
import { FileTree, MAIN_FILE } from "./file-tree";
import { MetadataPanel } from "./metadata-panel";
import { Button } from "@/components/ui/button";
import { getAsset, replaceFiles, updateAsset } from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import type {
  AssetDto,
  AssetFileDto,
  AssetRevisionDto,
  Paginated,
} from "@maple/shared";

/**
 * Skill 全页编辑器（三栏容器）。
 *
 * - 左栏文件树（220px）：主文件 + 附属文件目录树，新建/删除只改本地，保存时整包提交；
 * - 中栏代码编辑器（flex-1）：主内容走 PATCH /assets/:id，附属文件走
 *   PUT /assets/:id/files 整包替换；两个都脏时串行提交，成功后统一 reload；
 * - 右栏元信息面板（280px）：基本信息 / 来源 / 版本时间线（回滚、diff）；
 * - 响应式：<lg 退化为单栏 + 顶部分段控件切换（文件 / 编辑 / 信息）。
 *   用 matchMedia 单实例渲染 + hidden class 切换，避免同一组件树在
 *   Radix Tabs 的两个实例间丢状态。
 */

const MOBILE_PANES = [
  { value: "files", label: "文件", icon: FilesIcon },
  { value: "editor", label: "编辑", icon: PencilIcon },
  { value: "info", label: "信息", icon: InfoIcon },
] as const;

type MobilePane = (typeof MOBILE_PANES)[number]["value"];

type SkillEditorPageProps = {
  initialAsset: AssetDto;
  /** RSC 注入的版本历史第一页（page=1, pageSize=5） */
  initialRevisions: Paginated<AssetRevisionDto>;
};

export function SkillEditorPage({ initialAsset, initialRevisions }: SkillEditorPageProps) {
  const searchParams = useSearchParams();
  const [asset, setAsset] = React.useState<AssetDto>(initialAsset);
  const [content, setContent] = React.useState(initialAsset.content ?? "");
  const [files, setFiles] = React.useState<AssetFileDto[]>(initialAsset.files ?? []);
  const [selected, setSelected] = React.useState<string>(MAIN_FILE);
  const [changeNote, setChangeNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [mobilePane, setMobilePane] = React.useState<MobilePane>("editor");
  const [isWide, setIsWide] = React.useState(true);

  // ≥ 64rem 三栏并排；否则单栏 + 分段控件（SSR 初始按宽屏渲染避免水合抖动）
  React.useEffect(() => {
    const query = window.matchMedia("(min-width: 64rem)");
    const update = () => setIsWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  /* ------------------------------ 脏状态跟踪 ------------------------------ */

  const mainDirty = content !== (asset.content ?? "");

  const filesDirty = React.useMemo(() => {
    const original = asset.files ?? [];
    if (original.length !== files.length) return true;
    const byPath = new Map(original.map((file) => [file.path, file] as const));
    return files.some((file) => {
      const origin = byPath.get(file.path);
      return (
        !origin ||
        origin.content !== file.content ||
        origin.isExecutable !== file.isExecutable
      );
    });
  }, [asset.files, files]);

  const dirty = mainDirty || filesDirty;

  // 有未保存修改时拦截刷新 / 关闭页面，避免一键丢掉整段编辑
  React.useEffect(() => {
    if (!dirty) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty]);

  /* ------------------------------ 编辑与保存 ------------------------------ */

  const editingMain = selected === MAIN_FILE;
  const selectedFile = editingMain ? null : (files.find((file) => file.path === selected) ?? null);
  const editorValue = editingMain ? content : (selectedFile?.content ?? "");

  function handleEditorChange(next: string) {
    if (editingMain) {
      setContent(next);
    } else {
      setFiles((prev) =>
        prev.map((file) => (file.path === selected ? { ...file, content: next } : file)),
      );
    }
  }

  async function reload() {
    try {
      const fresh = await getAsset(asset.id);
      setAsset(fresh);
      setContent(fresh.content ?? "");
      const freshFiles = fresh.files ?? [];
      setFiles(freshFiles);
      setSelected((prev) =>
        prev !== MAIN_FILE && !freshFiles.some((file) => file.path === prev) ? MAIN_FILE : prev,
      );
    } catch {
      toast.error("保存成功，但刷新详情失败，请手动刷新页面");
    }
  }

  async function handleSave() {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      if (mainDirty) {
        const note = changeNote.trim();
        await updateAsset(asset.id, { content, ...(note ? { changeNote: note } : {}) });
      }
      if (filesDirty) {
        await replaceFiles(
          asset.id,
          files.map((file) => ({
            path: file.path,
            content: file.content,
            isExecutable: file.isExecutable,
          })),
        );
      }
      toast.success("已保存");
      setChangeNote("");
      await reload();
    } catch (err) {
      toast.error(toErrorMessage(err, "保存失败，请稍后重试"));
    } finally {
      setSaving(false);
    }
  }

  /* --------------------------- 附属文件新建 / 删除 --------------------------- */

  function handleCreateFile(path: string) {
    setFiles((prev) => [...prev, { path, content: "", isExecutable: false }]);
    setSelected(path);
  }

  function handleDeleteFile(path: string) {
    setFiles((prev) => prev.filter((file) => file.path !== path));
    setSelected((prev) => (prev === path ? MAIN_FILE : prev));
  }

  /* --------------------------------- 布局 --------------------------------- */

  const showFiles = isWide || mobilePane === "files";
  const showEditor = isWide || mobilePane === "editor";
  const showInfo = isWide || mobilePane === "info";

  return (
    <div className="space-y-4">
      {/* 页头：返回 + 标题 + 状态 + 版本 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="-ml-2 rounded-full text-muted-foreground"
        >
          <Link href={searchParams.size ? `/assets/skills?${searchParams}` : "/assets/skills"}>
            <ArrowLeftIcon aria-hidden />
            技能列表
          </Link>
        </Button>
        <h1 className="min-w-0 flex-1 truncate font-serif text-xl font-semibold tracking-tight">
          {asset.title || "未命名技能"}
        </h1>
        {dirty ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-400">
            <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
            有未保存修改
          </span>
        ) : null}
        <StatusBadge status={asset.status} />
        <VersionBadge version={asset.currentVersion} />
      </div>

      {/* 窄屏：三栏退化为分段控件切换 */}
      {!isWide ? (
        <div className="glass-bar-inline grid grid-cols-3 gap-1 p-1.5" role="tablist" aria-label="编辑器区域切换">
          {MOBILE_PANES.map((pane) => {
            const active = mobilePane === pane.value;
            const Icon = pane.icon;
            return (
              <button
                key={pane.value}
                type="button"
                role="tab"
                aria-selected={active}
                data-active={active || undefined}
                onClick={() => setMobilePane(pane.value)}
                className="bar-pill justify-center px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Icon className="size-4" aria-hidden />
                {pane.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* 三栏主体 */}
      <div
        className={cn(
          isWide
            ? "grid grid-cols-[220px_minmax(0,1fr)_280px] gap-4"
            : "flex flex-col gap-3",
          "h-[max(600px,calc(100dvh-16rem))]",
        )}
      >
        {/* 左栏：文件树 */}
        <div
          className={cn(
            "min-h-0",
            isWide ? "h-full" : "flex-1",
            !showFiles && "hidden",
          )}
        >
          <div className="h-full overflow-hidden rounded-[var(--radius-lg)] border border-border/70 bg-card/40">
            <FileTree
              files={files}
              selected={selected}
              onSelect={setSelected}
              onCreate={handleCreateFile}
              onDelete={handleDeleteFile}
              disabled={saving}
            />
          </div>
        </div>

        {/* 中栏：代码编辑器 */}
        <div
          className={cn(
            "min-h-0",
            isWide ? "h-full" : "flex-1",
            !showEditor && "hidden",
          )}
        >
          <CodeEditor
            fileName={editingMain ? MAIN_FILE : selected}
            value={editorValue}
            onChange={handleEditorChange}
            onSave={() => void handleSave()}
            saving={saving}
            dirty={editingMain ? mainDirty : filesDirty}
            changeNote={editingMain ? changeNote : undefined}
            onChangeChangeNote={editingMain ? setChangeNote : undefined}
          />
        </div>

        {/* 右栏：元信息面板 */}
        <div
          className={cn(
            "min-h-0",
            isWide ? "h-full" : "flex-1",
            !showInfo && "hidden",
          )}
        >
          <div className="h-full overflow-hidden rounded-[var(--radius-lg)] border border-border/70 bg-card/40">
            <MetadataPanel
              asset={asset}
              initialRevisions={initialRevisions}
              isDirty={dirty}
              onAssetSaved={setAsset}
              onContentMutated={() => void reload()}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
