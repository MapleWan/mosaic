"use client";

import {
  ArchiveIcon,
  ArrowUpCircleIcon,
  CheckIcon,
  EllipsisIcon,
  FolderGit2Icon,
  PencilIcon,
  TerminalIcon,
  Trash2Icon,
  UserRoundIcon,
} from "lucide-react";
import type { AssetDto } from "@maple/shared";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatRelative } from "@/lib/format";
import { extractSkillDescription } from "@/lib/skill-archive";
import { cn } from "@/lib/utils";
import {
  CategoryBadge,
  GENERATION_METHOD_ICON,
  GENERATION_METHOD_LABEL,
  SCOPE_LABEL,
  SECTION_LABEL,
  StatusBadge,
  VersionBadge,
  parseTags,
} from "./asset-meta";
import { AssetCheckbox } from "./asset-toolbar";

type MemoryCardProps = {
  asset: AssetDto;
  busy: boolean;
  selectable: boolean;
  selected: boolean;
  onToggleSelect: (id: string, checked: boolean) => void;
  onOpen: () => void;
  onEdit: () => void;
  onConfirm: () => void;
  onDiscard: () => void;
  onPromote: () => void;
  onDelete: () => void;
  onArchive: () => void;
};

export function MemoryCard({
  asset,
  busy,
  selectable,
  selected,
  onToggleSelect,
  onOpen,
  onConfirm,
  onDiscard,
  onPromote,
  onEdit,
  onDelete,
  onArchive,
}: MemoryCardProps) {
  const tags = parseTags(asset.tags);
  const title = asset.title || `未命名${SECTION_LABEL[asset.type]}`;
  const skill = asset.type === "skill";
  const preview = skill ? (extractSkillDescription(asset.content) ?? asset.content) : asset.content;
  const longPreview = preview.length > 160 || preview.split("\n", 4).length > 3;
  const isProject = asset.scope === "project";
  const ScopeIcon = isProject ? FolderGit2Icon : UserRoundIcon;
  const scope = isProject && asset.projectAnchorName ? asset.projectAnchorName : SCOPE_LABEL[asset.scope];
  const MethodIcon = asset.generationMethod && GENERATION_METHOD_ICON[asset.generationMethod];
  const pending = asset.status === "pending";
  const active = asset.status === "active";
  const promotable = active && asset.type === "memory" && !asset.promotedToId;

  return (
    <li className={cn(
      "group flex min-w-0 items-start gap-3 px-4 py-4 transition-colors last:rounded-b-xl sm:px-5 sm:py-5",
      selected ? "bg-primary/6" : "hover:bg-card",
    )}>
      {selectable && (
        <div className="pt-1">
          <AssetCheckbox
            checked={selected}
            disabled={busy}
            label={`选择「${title}」`}
            onChange={(next) => onToggleSelect(asset.id, next)}
          />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <h3 className="min-w-0 text-base leading-6 font-semibold">
            <button
              type="button"
              disabled={busy}
              onClick={onOpen}
              title={skill ? "打开编辑器" : "查看详情"}
              className="block max-w-full cursor-pointer rounded-sm text-left wrap-anywhere underline-offset-4 transition-colors outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {title}
            </button>
          </h3>
          <div className="flex items-center gap-1.5">
            <CategoryBadge category={asset.category} />
            {!selectable && <StatusBadge status={asset.status} />}
            {asset.promotedToId && <span className="text-xs text-muted-foreground">已晋升</span>}
          </div>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={onOpen}
          aria-label={`${skill ? "打开编辑器" : "查看全文"}：${title}`}
          className="mt-1.5 block w-full cursor-pointer rounded-sm text-left text-sm leading-relaxed text-foreground/80 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="line-clamp-3 wrap-anywhere whitespace-pre-wrap">{preview}</span>
          {longPreview && (
            <span className="text-xs font-medium text-primary underline-offset-4 hover:underline">
              {skill ? "打开编辑器" : "查看全文"}
            </span>
          )}
        </button>

        {tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {tags.map((tag) => (
              <span key={tag} className="wrap-anywhere">
                <span className="mr-px text-primary/70">#</span>{tag}
              </span>
            ))}
          </div>
        )}

        <div className="mt-3 flex flex-col gap-x-3 gap-y-2 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            {MethodIcon && asset.generationMethod && (
              <span className="hidden items-center gap-1 sm:inline-flex">
                <MethodIcon className="size-3.5" aria-hidden />
                {GENERATION_METHOD_LABEL[asset.generationMethod]}
              </span>
            )}
            <span
              className="inline-flex min-w-0 items-center gap-1"
              title={isProject && asset.projectAnchorName ? `项目级 · ${scope}` : scope}
            >
              <ScopeIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="max-w-40 truncate">{scope}</span>
            </span>
            {asset.sourceHarness && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <TerminalIcon className="size-3.5 shrink-0" aria-hidden />
                <span className="max-w-36 truncate">{asset.sourceHarness}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <time dateTime={asset.updatedAt} title={asset.updatedAt} suppressHydrationWarning>
                {formatRelative(asset.updatedAt)}
              </time>
              <VersionBadge version={asset.currentVersion} />
            </span>
          </div>

          <div className="flex shrink-0 items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-9 cursor-pointer text-muted-foreground sm:h-8"
              disabled={busy}
              onClick={onEdit}
            >
              <PencilIcon aria-hidden />
              编辑
            </Button>
            {pending && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 cursor-pointer text-muted-foreground hover:bg-destructive/10 hover:text-destructive sm:h-8"
                  disabled={busy}
                  onClick={onDiscard}
                >
                  丢弃
                </Button>
                <Button size="sm" className="ml-1 h-9 cursor-pointer px-3 sm:h-8" disabled={busy} onClick={onConfirm}>
                  <CheckIcon aria-hidden />
                  确认
                </Button>
              </>
            )}
            {!selectable && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`更多操作：${title}`}
                    disabled={busy}
                    className="cursor-pointer text-muted-foreground"
                  >
                    <EllipsisIcon aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-36">
                  {promotable && (
                    <DropdownMenuItem onSelect={onPromote}>
                      <ArrowUpCircleIcon aria-hidden />
                      晋升为规则
                    </DropdownMenuItem>
                  )}
                  {active && (
                    <>
                      <DropdownMenuItem onSelect={onArchive}>
                        <ArchiveIcon aria-hidden />
                        归档
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                    <Trash2Icon aria-hidden />
                    删除
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
