"use client";

import * as React from "react";
import { CalendarIcon, FolderIcon, ImageIcon, Loader2Icon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import { CopyButton } from "@/components/images/copy-button";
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { deleteImage, imageMarkdown, imageRawUrl } from "@/lib/api/images";
import { toErrorMessage } from "@/lib/api/client";
import type { ImageDto } from "@maple/shared";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

type ImageDetailDialogProps = {
  image: ImageDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spaceName: string;
  onDeleted: (id: string) => void;
};

/** 图片详情弹层：大图 + 元信息 + 复制 Markdown / URL + 删除。 */
export function ImageDetailDialog({
  image,
  open,
  onOpenChange,
  spaceName,
  onDeleted,
}: ImageDetailDialogProps) {
  const [deleting, setDeleting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [origin, setOrigin] = React.useState("");

  React.useEffect(() => {
    if (typeof window !== "undefined") setOrigin(window.location.origin);
  }, []);

  React.useEffect(() => {
    if (!open) {
      setDeleting(false);
      setError(null);
    }
  }, [open]);

  if (!image) return null;

  const raw = imageRawUrl(image.id);
  const absolute = origin ? `${origin}${raw}` : raw;

  async function handleDelete() {
    if (!image) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteImage(image.id);
      toast.success("图片已删除");
      onDeleted(image.id);
      onOpenChange(false);
    } catch (err) {
      const message = toErrorMessage(err, "删除失败，请稍后重试");
      setError(message);
      toast.error(message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-8">{image.originalName}</DialogTitle>
          <DialogDescription>
            上传于 {formatDate(image.createdAt)} · {spaceName}
          </DialogDescription>
        </DialogHeader>

        <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border/70 bg-muted/40">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={raw}
            alt={image.originalName}
            width={image.width}
            height={image.height}
            className="mx-auto max-h-[52vh] w-auto max-w-full object-contain"
          />
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <ImageIcon className="size-3.5" aria-hidden />
            <dt className="sr-only">尺寸</dt>
            <dd className="font-mono">
              {image.width}×{image.height}
            </dd>
          </div>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <dt className="sr-only">大小</dt>
            <dd className="font-mono">{formatBytes(image.sizeBytes)}</dd>
          </div>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <CalendarIcon className="size-3.5" aria-hidden />
            <dt className="sr-only">上传时间</dt>
            <dd className="truncate font-mono">{formatDate(image.createdAt)}</dd>
          </div>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <FolderIcon className="size-3.5" aria-hidden />
            <dt className="sr-only">空间</dt>
            <dd className="truncate">{spaceName}</dd>
          </div>
        </dl>

        <Separator />

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <p className="font-mono text-[0.7rem] tracking-wide text-muted-foreground uppercase">
              Markdown
            </p>
            <CopyButton
              value={imageMarkdown(image)}
              label="复制 Markdown"
              successMessage="Markdown 已复制"
              className="w-full [&>button]:w-full [&>button]:rounded-full"
            />
            <p className="truncate font-mono text-[0.65rem] text-muted-foreground">
              {imageMarkdown(image)}
            </p>
          </div>

          <div className="space-y-1.5">
            <p className="font-mono text-[0.7rem] tracking-wide text-muted-foreground uppercase">
              图片 URL
            </p>
            <CopyButton
              value={absolute}
              label="复制 URL"
              successMessage="图片链接已复制"
              className="w-full [&>button]:w-full [&>button]:rounded-full"
            />
            <p className="truncate font-mono text-[0.65rem] text-muted-foreground">{absolute}</p>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs leading-relaxed text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
          <Badge variant="outline" className="font-mono">
            {image.mime}
          </Badge>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="sm" className="rounded-full" disabled={deleting}>
                {deleting ? <Loader2Icon className="animate-spin" aria-hidden /> : <Trash2Icon aria-hidden />}
                删除图片
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogMedia>
                  <Trash2Icon aria-hidden />
                </AlertDialogMedia>
                <AlertDialogTitle>删除这张图片？</AlertDialogTitle>
                <AlertDialogDescription>
                  {image.source === "agent"
                    ? "删除后，引用它的智能体对话会显示破图，且无法恢复。"
                    : "删除后，已引用它的文章会显示破图，且无法恢复。"}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={deleting}
                  onClick={(event) => {
                    event.preventDefault();
                    void handleDelete();
                  }}
                >
                  {deleting ? "删除中…" : "确认删除"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </DialogContent>
    </Dialog>
  );
}

