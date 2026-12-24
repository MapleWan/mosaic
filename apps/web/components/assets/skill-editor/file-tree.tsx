"use client";

import * as React from "react";
import {
  ChevronRightIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  PlusIcon,
  TerminalIcon,
  TrashIcon,
} from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { AssetFileDto } from "@maple/shared";

/** 技能主文件：固定存在、固定第一位，不可删除也不可新建同名文件 */
export const MAIN_FILE = "SKILL.md";

type FileTreeProps = {
  files: AssetFileDto[];
  /** 当前选中项：MAIN_FILE 或附属文件 path */
  selected: string;
  onSelect: (key: string) => void;
  /** 新建文件（校验通过后回调，只改本地状态） */
  onCreate: (path: string) => void;
  /** 删除文件（确认后回调，只改本地状态） */
  onDelete: (path: string) => void;
  disabled?: boolean;
};

/** 目录树节点：目录由文件 path 的 `/` 前缀隐式推导，不单独持久化 */
type TreeFolder = {
  /** 最后一段目录名（根节点为空字符串） */
  name: string;
  /** 完整目录路径，如 scripts/lib */
  path: string;
  folders: TreeFolder[];
  files: AssetFileDto[];
};

/** 每层目录缩进（px） */
const INDENT = 12;

/** 把平铺的 path 列表拼成目录树：目录在前、文件在后，同级按名称升序 */
function buildTree(files: AssetFileDto[]): TreeFolder {
  const root: TreeFolder = { name: "", path: "", folders: [], files: [] };
  const folderIndex = new Map<string, TreeFolder>([["", root]]);

  for (const file of files) {
    const segments = file.path.split("/").filter(Boolean);
    if (segments.length === 0) continue;
    let parent = root;
    for (let index = 0; index < segments.length - 1; index += 1) {
      const folderPath = segments.slice(0, index + 1).join("/");
      let folder = folderIndex.get(folderPath);
      if (!folder) {
        folder = { name: segments[index], path: folderPath, folders: [], files: [] };
        folderIndex.set(folderPath, folder);
        parent.folders.push(folder);
      }
      parent = folder;
    }
    parent.files.push(file);
  }

  function sortFolder(folder: TreeFolder) {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name));
    folder.files.sort((a, b) => a.path.localeCompare(b.path));
    folder.folders.forEach(sortFolder);
  }
  sortFolder(root);
  return root;
}

/** 某个文件路径的所有祖先目录，如 a/b/c.md → ["a", "a/b"] */
function ancestorPaths(path: string): string[] {
  const segments = path.split("/").filter(Boolean);
  const result: string[] = [];
  for (let index = 1; index < segments.length; index += 1) {
    result.push(segments.slice(0, index).join("/"));
  }
  return result;
}

/**
 * 技能文件树：主文件置顶 + 附属文件按路径展示为可折叠目录树。
 *
 * - 目录由 `path` 的 `/` 推导（如 scripts/build.sh → scripts/build.sh），
 *   没有独立「空目录」概念：删光目录内文件，目录自动消失；
 * - 新建文件在树内联输入：顶部「+」在根目录新建，目录行悬停「+」预填该目录前缀；
 * - 删除走 AlertDialog 二次确认；新旧目录切换只改本地状态，
 *   由父级在「保存」时通过 PUT /assets/:id/files 整包提交。
 */
export function FileTree({
  files,
  selected,
  onSelect,
  onCreate,
  onDelete,
  disabled = false,
}: FileTreeProps) {
  /** 折叠的目录路径集合（默认全部展开，新增目录自然展开） */
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set());
  /** 内联新建位置：null 未在新建；"" 根目录；其余为目录路径 */
  const [creatingIn, setCreatingIn] = React.useState<string | null>(null);
  const [newPath, setNewPath] = React.useState("");
  const [newPathError, setNewPathError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<string | null>(null);

  const tree = React.useMemo(() => buildTree(files), [files]);

  // 选中项变化（新建后自动选中 / reload 保持选中）时展开它所在的目录
  React.useEffect(() => {
    const ancestors = ancestorPaths(selected);
    if (ancestors.length === 0) return;
    setCollapsed((prev) => {
      if (!ancestors.some((path) => prev.has(path))) return prev;
      const next = new Set(prev);
      for (const path of ancestors) next.delete(path);
      return next;
    });
  }, [selected]);

  function toggleFolder(path: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function startCreate(parent: string) {
    setCreatingIn(parent);
    setNewPath(parent ? `${parent}/` : "");
    setNewPathError(null);
    if (parent) {
      // 在折叠目录上触发时先展开，保证输入框可见
      setCollapsed((prev) => {
        if (!prev.has(parent)) return prev;
        const next = new Set(prev);
        next.delete(parent);
        return next;
      });
    }
  }

  function cancelCreate() {
    setCreatingIn(null);
    setNewPath("");
    setNewPathError(null);
  }

  function validatePath(raw: string): string | null {
    const path = raw.trim();
    if (!path) return "请输入文件路径";
    if (path.startsWith("/")) return "路径不能以 / 开头";
    if (path.endsWith("/")) return "路径需要以文件名结尾";
    if (path.includes("..")) return "路径不能包含 ..";
    if (path.includes("\\")) return "路径分隔符请使用 /";
    if (path.length > 500) return "路径不能超过 500 个字符";
    const segments = path.split("/");
    if (segments.some((segment) => !segment || segment === ".")) {
      return "路径不能包含空的目录名";
    }
    if (segments.some((segment) => segment.trim() !== segment)) {
      return "目录名或文件名不能包含首尾空格";
    }
    if (path === MAIN_FILE) return "SKILL.md 是主文件，请在顶部直接编辑";
    if (files.some((file) => file.path === path)) return "已存在同名文件";
    if (files.some((file) => file.path.startsWith(`${path}/`))) {
      return "已存在同名目录，不能用作文件名";
    }
    const blocking = files.find((file) => path.startsWith(`${file.path}/`));
    if (blocking) return `${blocking.path} 是已有文件，不能作为目录`;
    return null;
  }

  function handleConfirmCreate() {
    const error = validatePath(newPath);
    if (error) {
      setNewPathError(error);
      return;
    }
    onCreate(newPath.trim());
    setCreatingIn(null);
    setNewPath("");
    setNewPathError(null);
  }

  function renderCreateForm(depth: number) {
    return (
      <li className="py-1" style={{ paddingLeft: 4 + depth * INDENT }}>
        <div className="space-y-1 px-1">
          <Input
            value={newPath}
            autoFocus
            onChange={(event) => {
              setNewPath(event.target.value);
              setNewPathError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleConfirmCreate();
              }
              if (event.key === "Escape") cancelCreate();
            }}
            placeholder={depth === 0 ? "如 scripts/build.sh" : "文件名，如 build.sh"}
            maxLength={500}
            aria-label="新文件路径"
            className="h-7 font-mono text-xs"
          />
          {newPathError ? (
            <p role="alert" className="px-1 text-[0.65rem] text-destructive">
              {newPathError}
            </p>
          ) : null}
          <div className="flex items-center gap-1 pt-0.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 flex-1 rounded-full text-xs"
              disabled={!newPath.trim()}
              onClick={handleConfirmCreate}
            >
              创建
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 rounded-full text-xs"
              onClick={cancelCreate}
            >
              取消
            </Button>
          </div>
        </div>
      </li>
    );
  }

  function renderChildren(folder: TreeFolder, depth: number): React.ReactNode {
    return (
      <>
        {folder.folders.map((child) => {
          const expanded = !collapsed.has(child.path);
          return (
            <li key={`dir:${child.path}`}>
              <div className="group flex items-center gap-1 rounded-[var(--radius-md)] pr-1 text-xs transition-colors hover:bg-muted/60">
                <button
                  type="button"
                  onClick={() => toggleFolder(child.path)}
                  aria-expanded={expanded}
                  title={child.path}
                  className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pr-1 text-left text-foreground/85"
                  style={{ paddingLeft: 8 + depth * INDENT }}
                >
                  <ChevronRightIcon
                    className={cn(
                      "size-3 shrink-0 text-muted-foreground transition-transform duration-150 ease-[var(--ease-maple)]",
                      expanded && "rotate-90",
                    )}
                    aria-hidden
                  />
                  {expanded ? (
                    <FolderOpenIcon
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  ) : (
                    <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="truncate font-mono">{child.name}</span>
                </button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                  disabled={disabled || creatingIn !== null}
                  title={`在 ${child.path} 中新建文件`}
                  onClick={() => startCreate(child.path)}
                >
                  <PlusIcon aria-hidden />
                  <span className="sr-only">在 {child.path} 中新建文件</span>
                </Button>
              </div>
              {expanded ? (
                <ul role="group" aria-label={child.path}>
                  {renderChildren(child, depth + 1)}
                  {creatingIn === child.path ? renderCreateForm(depth + 1) : null}
                </ul>
              ) : null}
            </li>
          );
        })}

        {folder.files.map((file) => {
          const active = selected === file.path;
          return (
            <li
              key={`file:${file.path}`}
              className={cn(
                "group flex items-center gap-1 rounded-[var(--radius-md)] pr-1 text-xs transition-colors",
                active ? "bg-accent text-accent-foreground" : "hover:bg-muted/60",
              )}
            >
              <button
                type="button"
                onClick={() => onSelect(file.path)}
                aria-current={active ? "true" : undefined}
                title={file.path}
                className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-2 text-left"
                style={{ paddingLeft: 8 + depth * INDENT }}
              >
                {file.isExecutable ? (
                  <TerminalIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <FileIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="truncate font-mono">{file.path.split("/").pop()}</span>
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                disabled={disabled}
                title={`删除 ${file.path}`}
                onClick={() => setDeleteTarget(file.path)}
              >
                <TrashIcon className="text-muted-foreground" aria-hidden />
                <span className="sr-only">删除 {file.path}</span>
              </Button>
            </li>
          );
        })}
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-border/60 bg-muted/20 px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">文件</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title="新建附属文件"
          disabled={disabled || creatingIn !== null}
          onClick={() => startCreate("")}
        >
          <PlusIcon aria-hidden />
          <span className="sr-only">新建附属文件</span>
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {/* 主文件：置顶固定，不可删除 */}
        <button
          type="button"
          onClick={() => onSelect(MAIN_FILE)}
          aria-current={selected === MAIN_FILE ? "true" : undefined}
          className={cn(
            "flex w-full items-center gap-2 rounded-[var(--radius-md)] px-2 py-1.5 text-left text-xs transition-colors",
            selected === MAIN_FILE
              ? "bg-accent text-accent-foreground"
              : "text-foreground/85 hover:bg-muted/60",
          )}
        >
          <FileTextIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate font-mono">{MAIN_FILE}</span>
          <span className="ml-auto shrink-0 rounded bg-primary/10 px-1 py-0.5 text-[0.6rem] font-medium text-primary">
            主文件
          </span>
        </button>

        {/* 附属文件目录树 */}
        {files.length === 0 && creatingIn === null ? (
          <p className="px-2 py-3 text-xs leading-relaxed text-muted-foreground">
            暂无附属文件。可新建脚本、模板等随技能一起同步，路径中的 / 会显示为目录。
          </p>
        ) : null}
        <ul>
          {creatingIn === "" ? renderCreateForm(0) : null}
          {renderChildren(tree, 0)}
        </ul>
      </div>

      {/* 删除确认 */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent className="data-[size=default]:sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogMedia>
              <TrashIcon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>删除 {deleteTarget}？</AlertDialogTitle>
            <AlertDialogDescription>
              文件会从技能包中移除，点「保存」后才真正提交；放弃修改（不保存）即可找回。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(event) => {
                event.preventDefault();
                if (deleteTarget) onDelete(deleteTarget);
                setDeleteTarget(null);
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
