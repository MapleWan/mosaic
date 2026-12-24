"use client";

import * as React from "react";
import {
  FileIcon,
  FileTextIcon,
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

/**
 * 技能文件树：主文件 + 附属文件平铺（带路径前缀，不做树形展开——
 * 技能附属文件通常个位数，平铺反而更一目了然）。
 *
 * - 新建文件在树内联输入，校验规则见 validatePath；
 * - 删除走 AlertDialog 二次确认；新建与删除都只改本地状态，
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
  const [creating, setCreating] = React.useState(false);
  const [newPath, setNewPath] = React.useState("");
  const [newPathError, setNewPathError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<string | null>(null);

  function validatePath(raw: string): string | null {
    const path = raw.trim();
    if (!path) return "请输入文件路径";
    if (path.startsWith("/")) return "路径不能以 / 开头";
    if (path.includes("..")) return "路径不能包含 ..";
    if (path.includes("\\")) return "路径分隔符请使用 /";
    if (path.length > 500) return "路径不能超过 500 个字符";
    if (path === MAIN_FILE) return "SKILL.md 是主文件，请在顶部直接编辑";
    if (files.some((file) => file.path === path)) return "已存在同名文件";
    return null;
  }

  function handleConfirmCreate() {
    const error = validatePath(newPath);
    if (error) {
      setNewPathError(error);
      return;
    }
    onCreate(newPath.trim());
    setCreating(false);
    setNewPath("");
    setNewPathError(null);
  }

  function cancelCreate() {
    setCreating(false);
    setNewPath("");
    setNewPathError(null);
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
          disabled={disabled || creating}
          onClick={() => setCreating(true)}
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

        {/* 新建文件：内联输入 + 校验提示 */}
        {creating ? (
          <div className="space-y-1 px-1 py-1.5">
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
              placeholder="如 scripts/build.sh"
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
        ) : null}

        {/* 附属文件：平铺展示（路径即语义），悬停出现删除 */}
        {files.length === 0 && !creating ? (
          <p className="px-2 py-3 text-xs leading-relaxed text-muted-foreground">
            暂无附属文件。可新建脚本、模板等随技能一起同步。
          </p>
        ) : null}
        <ul>
          {files.map((file) => {
            const active = selected === file.path;
            return (
              <li
                key={file.path}
                className={cn(
                  "group flex items-center gap-1 rounded-[var(--radius-md)] px-2 py-1.5 text-xs transition-colors",
                  active ? "bg-accent text-accent-foreground" : "hover:bg-muted/60",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(file.path)}
                  aria-current={active ? "true" : undefined}
                  title={file.path}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {file.isExecutable ? (
                    <TerminalIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  ) : (
                    <FileIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="truncate font-mono">{file.path}</span>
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
