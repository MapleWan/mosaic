"use client";

/**
 * 封面选择器：图片库网格 + 现场上传 + 预览 / 清除。
 * 打开时刷新列表（别的页面可能刚传过图），列表失败可重试，不影响正文编辑。
 */
import * as React from "react";
import { ImageIcon, ImagePlusIcon, Loader2Icon, RefreshCwIcon, XIcon } from "lucide-react";
import type { ImageDto } from "@maple/shared";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toErrorMessage } from "@/lib/api/client";
import { imageSrc, listImages, uploadImages } from "@/lib/api/editor";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 24;

export type CoverValue = {
  id: string;
  /** 预览地址（通常是 /api/images/{id}） */
  url: string;
};

type CoverPickerProps = {
  spaceId?: string;
  value: CoverValue | null;
  onChange: (next: CoverValue | null) => void;
  disabled?: boolean;
  /** 供外部 label 关联 */
  labelId?: string;
};

/**
 * 对话框内容必须是模块级组件：
 * 若在 CoverPicker 内部定义，每次 setState 都会生成新的组件类型，
 * React 会把整棵 Dialog 子树卸载重挂（图片列表闪烁、滚动位置丢失）。
 */
type CoverDialogContentProps = {
  images: ImageDto[];
  loading: boolean;
  uploading: boolean;
  error: string | null;
  page: number;
  totalPages: number;
  selectedId?: string;
  disabled?: boolean;
  uploadInputRef: React.RefObject<HTMLInputElement | null>;
  onChoose: (image: ImageDto) => void;
  onReload: () => void;
  onLoadMore: () => void;
  onUpload: (files: FileList | null) => void;
};

function CoverDialogContent({
  images,
  loading,
  uploading,
  error,
  page,
  totalPages,
  selectedId,
  disabled,
  uploadInputRef,
  onChoose,
  onReload,
  onLoadMore,
  onUpload,
}: CoverDialogContentProps) {
  return (
    <DialogContent className="glass-panel max-h-[85vh] overflow-hidden sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle className="font-serif">选择封面</DialogTitle>
        <DialogDescription>
          只展示当前空间的图片；上传的新图会立即出现在最前面。
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={uploadInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          multiple
          className="sr-only"
          aria-label="上传封面图片"
          onChange={(event) => onUpload(event.target.files)}
        />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={uploading || disabled}
          onClick={() => uploadInputRef.current?.click()}
        >
          {uploading ? (
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
          ) : (
            <ImagePlusIcon className="size-4" aria-hidden />
          )}
          {uploading ? "上传中…" : "上传新图"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={loading} onClick={onReload}>
          <RefreshCwIcon className={cn("size-4", loading && "animate-spin")} aria-hidden />
          刷新
        </Button>
        {error && (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="-mx-1 min-h-40 overflow-y-auto px-1">
        {loading && images.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground" role="status">
            正在加载图片…
          </p>
        ) : images.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            这个空间还没有图片，先上传一张吧。
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {images.map((image) => {
              const active = selectedId === image.id;
              return (
                <li key={image.id}>
                  <button
                    type="button"
                    className={cn(
                      "group relative block w-full overflow-hidden rounded-lg border transition-shadow",
                      "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                      active
                        ? "border-primary ring-3 ring-primary/25"
                        : "border-border hover:border-primary/40",
                    )}
                    aria-label={`选择封面 ${image.originalName}`}
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() => onChoose(image)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={image.thumbUrl || imageSrc(image.id)}
                      alt={image.originalName}
                      loading="lazy"
                      className="aspect-[4/3] w-full object-cover"
                    />
                    <span className="line-clamp-1 bg-card/85 px-1.5 py-1 text-left text-[0.7rem] text-muted-foreground">
                      {image.originalName}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {page < totalPages && (
        <div className="flex justify-center pt-1">
          <Button type="button" variant="outline" size="sm" disabled={loading} onClick={onLoadMore}>
            {loading ? "加载中…" : "加载更多"}
          </Button>
        </div>
      )}
    </DialogContent>
  );
}

export function CoverPicker({ spaceId, value, onChange, disabled, labelId }: CoverPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [images, setImages] = React.useState<ImageDto[]>([]);
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const uploadInputRef = React.useRef<HTMLInputElement>(null);

  const load = React.useCallback(
    async (nextPage: number, append: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const result = await listImages({ spaceId, page: nextPage, pageSize: PAGE_SIZE });
        setImages((prev) => (append ? [...prev, ...result.items] : result.items));
        setPage(result.page);
        setTotalPages(result.totalPages);
      } catch (loadError) {
        setError(toErrorMessage(loadError, "图片库加载失败"));
      } finally {
        setLoading(false);
      }
    },
    [spaceId],
  );

  React.useEffect(() => {
    if (!open) return;
    void load(1, false);
  }, [load, open]);

  const choose = React.useCallback(
    (image: ImageDto) => {
      onChange({ id: image.id, url: image.url || imageSrc(image.id) });
      setOpen(false);
    },
    [onChange],
  );

  async function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const list = Array.from(files).filter((file) => file.type.startsWith("image/"));
    if (list.length === 0) {
      toast.error("只能上传图片文件");
      return;
    }

    setUploading(true);
    setError(null);
    try {
      const created = await uploadImages(list, spaceId);
      if (created.length === 0) throw new Error("服务端没有返回图片信息");
      setImages((prev) => [...created, ...prev]);
      choose(created[0]);
      toast.success(`已上传 ${created.length} 张图片，并设为封面`);
    } catch (uploadError) {
      const message = toErrorMessage(uploadError, "上传失败，请稍后重试");
      setError(message);
      toast.error(`封面上传失败：${message}`);
    } finally {
      setUploading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
    }
  }

  const dialogProps: CoverDialogContentProps = {
    images,
    loading,
    uploading,
    error,
    page,
    totalPages,
    selectedId: value?.id,
    disabled,
    uploadInputRef,
    onChoose: choose,
    onReload: () => void load(1, false),
    onLoadMore: () => void load(page + 1, true),
    onUpload: (files) => void handleUpload(files),
  };

  return (
    <div className="space-y-2">
      {value ? (
        <div className="overflow-hidden rounded-lg border border-border bg-muted/40">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={value.url || imageSrc(value.id)}
            alt="当前封面预览"
            className="aspect-[16/9] w-full object-cover"
          />
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <span className="font-mono text-[0.7rem] text-muted-foreground">
              {value.id.slice(0, 10)}…
            </span>
            <div className="flex items-center gap-1">
              <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger asChild>
                  <Button type="button" variant="ghost" size="xs" disabled={disabled}>
                    更换
                  </Button>
                </DialogTrigger>
                <CoverDialogContent {...dialogProps} />
              </Dialog>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                aria-label="清除封面"
                disabled={disabled}
                onClick={() => onChange(null)}
              >
                <XIcon className="size-3" aria-hidden />
                清除
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="h-20 w-full flex-col gap-1 rounded-lg border-dashed text-muted-foreground"
              aria-labelledby={labelId}
              disabled={disabled}
            >
              <ImageIcon className="size-5" aria-hidden />
              <span className="text-xs">从图片库选择 / 上传</span>
            </Button>
          </DialogTrigger>
          <CoverDialogContent {...dialogProps} />
        </Dialog>
      )}
    </div>
  );
}
