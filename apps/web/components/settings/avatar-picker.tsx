"use client";

import * as React from "react";
import { ImageOffIcon, ImagesIcon, Loader2Icon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toErrorMessage } from "@/lib/api/client";
import { fetchAllImages, imageRawUrl, imageThumbUrl } from "@/lib/api/images";
import { cn } from "@/lib/utils";
import type { ImageDto } from "@maple/shared";

type AvatarPickerProps = {
  value: string | null;
  onChange: (imageId: string | null) => void;
  siteName: string;
};

/** 头像选择器：从图片库挑一张，支持清除；本地预览，不额外上传。 */
export function AvatarPicker({ value, onChange, siteName }: AvatarPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [images, setImages] = React.useState<ImageDto[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setImages(await fetchAllImages());
    } catch (err) {
      setError(toErrorMessage(err, "图片库加载失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  // 打开时按需加载；失败后不自动重试（避免接口故障时循环请求），由按钮触发
  React.useEffect(() => {
    if (open && !images && !loading && !error) void load();
  }, [open, images, loading, error, load]);

  function pick(id: string) {
    onChange(id);
    setOpen(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex items-center gap-3">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageRawUrl(value)}
            alt={`${siteName} 的当前头像`}
            width={64}
            height={64}
            className="size-16 shrink-0 rounded-full border border-border/70 object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="grid size-16 shrink-0 place-items-center rounded-full border border-border/70 bg-accent font-serif text-xl font-semibold text-accent-foreground"
          >
            {(siteName.trim() || "M").slice(0, 1)}
          </span>
        )}
        <div className="text-xs text-muted-foreground">
          <p>头像会显示在你的个人主页（关于我）。</p>
          <p className="mt-0.5">未选择时用站名首字占位。</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="rounded-full">
              <ImagesIcon aria-hidden />
              从图片库选择
            </Button>
          </DialogTrigger>

          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>选择头像</DialogTitle>
              <DialogDescription>从已上传的图片中挑选，点击即应用。</DialogDescription>
            </DialogHeader>

            <div className="max-h-[56vh] overflow-y-auto pr-1">
              {loading && (
                <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" aria-hidden />
                  正在加载图片库…
                </p>
              )}

              {!loading && error && (
                <div className="space-y-3 py-6 text-sm">
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setImages(null);
                      setError(null);
                    }}
                  >
                    重试
                  </Button>
                </div>
              )}

              {!loading && !error && images?.length === 0 && (
                <div className="flex flex-col items-center gap-2 py-10 text-center">
                  <ImageOffIcon className="size-6 text-muted-foreground" aria-hidden />
                  <p className="text-sm text-muted-foreground">
                    图片库还没有图片，先去图片库上传一张。
                  </p>
                </div>
              )}

              {!loading && !error && images && images.length > 0 && (
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {images.map((image) => {
                    const selected = image.id === value;
                    return (
                      <li key={image.id}>
                        <button
                          type="button"
                          onClick={() => pick(image.id)}
                          aria-pressed={selected}
                          title={image.originalName}
                          className={cn(
                            "block w-full overflow-hidden rounded-[var(--radius-md)] border bg-muted/40 transition-colors",
                            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
                            selected
                              ? "border-primary ring-2 ring-primary/40"
                              : "border-border/70 hover:border-primary/50",
                          )}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={imageThumbUrl(image.id)}
                            alt={image.originalName}
                            width={image.width}
                            height={image.height}
                            loading="lazy"
                            className="aspect-square w-full object-cover"
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <DialogFooter>
              {value && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="rounded-full"
                  onClick={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                >
                  <XIcon aria-hidden />
                  清除头像
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => setOpen(false)}
              >
                取消
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {value && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => onChange(null)}
          >
            <XIcon aria-hidden />
            清除
          </Button>
        )}
      </div>
    </div>
  );
}
