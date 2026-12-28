"use client";

import * as React from "react";
import {
  ArchiveIcon,
  ArrowUpCircleIcon,
  CheckIcon,
  FolderGit2Icon,
  PencilIcon,
  TerminalIcon,
  Trash2Icon,
  UserIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  CategoryBadge,
  GENERATION_METHOD_ICON,
  GENERATION_METHOD_LABEL,
  SCOPE_LABEL,
  StatusBadge,
  VersionBadge,
  parseTags,
} from "./asset-meta";
import { formatRelative } from "@/lib/format";
import { extractSkillDescription } from "@/lib/skill-archive";
import { cn } from "@/lib/utils";
import type { AssetDto } from "@maple/shared";

type MemoryCardProps = {
  asset: AssetDto;
  /** 是否处于操作中（禁用按钮） */
  busy?: boolean;
  /** 收件箱左侧多选框；由父级管理选中态 */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string, next: boolean) => void;
  /** 打开资产详情（点击标题 / 「查看全文」进入查看弹窗；skill 列表则进入全页编辑器）；提供后标题可点击 */
  onOpen?: (asset: AssetDto) => void;
  /** 标题按钮的 title 提示，默认「查看详情」（skill 列表传「打开编辑器」） */
  openTitle?: string;
  /** 长正文预览下的入口文案，默认「查看全文」（skill 列表传「打开编辑器」） */
  moreLabel?: string;
  /** 是否展示状态徽标（默认展示；收件箱里全是待确认，传 false 去掉冗余徽标） */
  showStatus?: boolean;
  onConfirm?: (asset: AssetDto) => void;
  onDiscard?: (asset: AssetDto) => void;
  onPromote?: (asset: AssetDto) => void;
  onEdit?: (asset: AssetDto) => void;
  onDelete?: (asset: AssetDto) => void;
  onArchive?: (asset: AssetDto) => void;
};

/** 正文预览的字符阈值：超过或换行较多时按 3 行截断，引导进查看弹窗读全文 */
const PREVIEW_LENGTH = 160;

/**
 * 单条记忆 / 资产卡片。
 *
 * - 标题行 + 类别 badge（可选状态 badge）；generationMethod 有值时展示来源图标；
 * - 正文 3 行预览（超长时给出「查看全文」，正文完整内容与原始素材对照收进查看弹窗）；
 * - 轻量 #tag 文字标签；
 * - 底栏左侧元信息（scope 标记 / 来源 harness / 相对时间 / 版本号），右侧操作按钮；
 * - 操作按回调按需渲染：pending 显示确认 / 丢弃，active 记忆显示晋升，其余显示编辑 / 归档 / 删除。
 *
 * 纯展示组件，所有写操作通过回调交给父级（asset-list / asset-inbox）统一处理。
 */
export function MemoryCard({
  asset,
  busy = false,
  selectable = false,
  selected = false,
  onToggleSelect,
  onOpen,
  openTitle = "查看详情",
  moreLabel = "查看全文",
  showStatus = true,
  onConfirm,
  onDiscard,
  onPromote,
  onEdit,
  onDelete,
  onArchive,
}: MemoryCardProps) {
  const tags = React.useMemo(() => parseTags(asset.tags), [asset.tags]);
  // 技能卡片的正文预览只展示 SKILL.md frontmatter 的 description，缺失时回退到主内容
  const preview =
    asset.type === "skill"
      ? (extractSkillDescription(asset.content) ?? asset.content)
      : asset.content;
  const isLong = preview.length > PREVIEW_LENGTH || (preview.match(/\n/g)?.length ?? 0) >= 3;

  const isProject = asset.scope === "project";
  const MethodIcon = asset.generationMethod
    ? GENERATION_METHOD_ICON[asset.generationMethod]
    : null;

  return (
    <li
      className={cn(
        "group rounded-[var(--radius-lg)] border p-4 transition-[background-color,border-color,box-shadow] duration-[var(--motion-standard)] ease-[var(--ease-maple)]",
        selected
          ? "border-primary/50 bg-primary/[0.04] ring-1 ring-primary/25"
          : "border-border/70 bg-card/40 hover:border-border hover:bg-card/70",
      )}
    >
      <div className="flex items-start gap-3">
        {selectable ? (
          // label 包一层放大点击热区，负外边距把 28px 热区中心对齐到标题中线
          <label className="-m-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-full transition-colors hover:bg-muted has-[:disabled]:cursor-not-allowed">
            <input
              type="checkbox"
              checked={selected}
              disabled={busy}
              onChange={(event) => onToggleSelect?.(asset.id, event.target.checked)}
              aria-label={`选择「${asset.title || "未命名记忆"}」`}
              className="size-4 cursor-pointer rounded border-border accent-[var(--primary)] disabled:cursor-not-allowed"
            />
          </label>
        ) : null}

        <div className="min-w-0 flex-1">
          {/* 标题行 + badges */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <h3 className="min-w-0 flex-1 text-[0.95rem] font-semibold leading-snug tracking-[-0.005em] text-balance break-words">
              {onOpen ? (
                <button
                  type="button"
                  onClick={() => onOpen(asset)}
                  title={openTitle}
                  className="rounded-sm text-left break-words underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {asset.title || <span className="text-muted-foreground">未命名记忆</span>}
                </button>
              ) : (
                asset.title || <span className="text-muted-foreground">未命名记忆</span>
              )}
            </h3>
            <CategoryBadge category={asset.category} />
            {showStatus ? <StatusBadge status={asset.status} /> : null}
          </div>

          {/* 正文：列表里只留 3 行预览，完整内容（含原始素材对照）进查看弹窗 */}
          <p
            className={cn(
              "mt-1.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground/80 text-pretty",
              isLong && onOpen && "line-clamp-3",
            )}
          >
            {preview}
          </p>
          {isLong && onOpen ? (
            <button
              type="button"
              onClick={() => onOpen(asset)}
              aria-label={`${moreLabel}：${asset.title || "未命名记忆"}`}
              className="mt-1 inline-flex items-center gap-0.5 rounded-sm text-xs font-medium text-primary underline-offset-4 transition-colors hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {moreLabel}
            </button>
          ) : null}

          {/* 标签：轻量 #tag 文字，不用灰底胶囊，避免和徽标抢注意力 */}
          {tags.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {tags.map((tag) => (
                <span key={tag} className="text-xs text-muted-foreground">
                  <span className="mr-px text-primary/50 transition-colors group-hover:text-primary/70">#</span>
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* 底栏：左侧元信息、右侧操作，合并成一行减少纵向堆叠 */}
      <div className="mt-3 flex flex-col gap-2 border-t border-border/50 pt-3 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {MethodIcon ? (
            <span
              className="inline-flex items-center gap-1"
              title={asset.generationMethod ? GENERATION_METHOD_LABEL[asset.generationMethod] : undefined}
            >
              <MethodIcon className="size-3.5 shrink-0" aria-hidden />
              {asset.generationMethod ? GENERATION_METHOD_LABEL[asset.generationMethod] : null}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            {isProject ? (
              <FolderGit2Icon className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <UserIcon className="size-3.5 shrink-0" aria-hidden />
            )}
            {SCOPE_LABEL[asset.scope]}
            {isProject && asset.projectAnchorName ? ` · ${asset.projectAnchorName}` : ""}
          </span>
          {asset.sourceHarness ? (
            <span className="inline-flex items-center gap-1">
              <TerminalIcon className="size-3.5 shrink-0" aria-hidden />
              {asset.sourceHarness}
            </span>
          ) : null}
          <span title={asset.updatedAt}>更新于 {formatRelative(asset.updatedAt)}</span>
          <VersionBadge version={asset.currentVersion} />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {asset.status === "pending" && onConfirm ? (
            <Button
              type="button"
              size="sm"
              variant="default"
              className="rounded-full"
              disabled={busy}
              onClick={() => onConfirm(asset)}
            >
              <CheckIcon aria-hidden />
              确认
            </Button>
          ) : null}
          {asset.status === "pending" && onDiscard ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-full"
              disabled={busy}
              onClick={() => onDiscard(asset)}
            >
              <XIcon aria-hidden />
              丢弃
            </Button>
          ) : null}
          {asset.status === "active" && asset.type === "memory" && onPromote ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-full"
              disabled={busy}
              onClick={() => onPromote(asset)}
            >
              <ArrowUpCircleIcon aria-hidden />
              晋升为规则
            </Button>
          ) : null}
          {onArchive && asset.status === "active" ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-full"
              disabled={busy}
              onClick={() => onArchive(asset)}
            >
              <ArchiveIcon aria-hidden />
              归档
            </Button>
          ) : null}
          {onEdit ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="rounded-full"
              disabled={busy}
              onClick={() => onEdit(asset)}
              title="编辑"
            >
              <PencilIcon aria-hidden />
              <span className="sr-only">编辑 {asset.title || "记忆"}</span>
            </Button>
          ) : null}
          {onDelete ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="rounded-full text-destructive hover:text-destructive"
              disabled={busy}
              onClick={() => onDelete(asset)}
              title="删除"
            >
              <Trash2Icon aria-hidden />
              <span className="sr-only">删除 {asset.title || "记忆"}</span>
            </Button>
          ) : null}
        </div>
      </div>
    </li>
  );
}
