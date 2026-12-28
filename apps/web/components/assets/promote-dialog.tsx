"use client";

import { ArrowUpCircleIcon, Loader2Icon } from "lucide-react";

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
import { CategoryBadge } from "./asset-meta";
import type { AssetDto } from "@maple/shared";

type PromoteDialogProps = {
  /** 待晋升的记忆；为 null 时弹窗关闭 */
  asset: AssetDto | null;
  busy?: boolean;
  onConfirm: (asset: AssetDto) => void;
  onClose: () => void;
};

/**
 * 晋升确认弹窗：把一条 active 记忆提炼为规则前，先预览将要生成的规则内容。
 *
 * 规则标题沿用记忆标题、正文沿用记忆内容，用户可先看清再确认；
 * 确认后由父级调用 promoteAsset，返回的新规则条目在列表里刷新。
 */
export function PromoteDialog({ asset, busy = false, onConfirm, onClose }: PromoteDialogProps) {
  return (
    <AlertDialog
      open={asset !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <AlertDialogContent className="data-[size=default]:sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogMedia>
            <ArrowUpCircleIcon aria-hidden />
          </AlertDialogMedia>
          <AlertDialogTitle>晋升为规则？</AlertDialogTitle>
          <AlertDialogDescription>
            将基于这条记忆生成一条长期生效的规则，同步给所有编码会话。原记忆保留，可随时归档。
          </AlertDialogDescription>
        </AlertDialogHeader>

        {asset ? (
          <div className="rounded-[var(--radius-md)] border border-border/70 bg-muted/40 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-sm font-medium">{asset.title || "未命名规则"}</p>
              <CategoryBadge category={asset.category} />
            </div>
            <p className="mt-2 max-h-40 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">
              {asset.content}
            </p>
          </div>
        ) : null}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              if (asset) onConfirm(asset);
            }}
          >
            {busy ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            {busy ? "晋升中…" : "确认晋升"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
