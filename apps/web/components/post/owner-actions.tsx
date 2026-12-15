"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  PencilIcon,
  Share2Icon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { api, CSRF_HEADER, ensureCsrfToken, toErrorMessage } from "@/lib/api/client";

type OwnerActionsProps = {
  post: {
    id: string;
    slug: string;
    spaceSlug: string;
    title: string;
    visibility: "public" | "private";
    status: "draft" | "published";
  };
  /** 所在空间可见性：私密空间会把内部公开文章一起按住，切换时要说清真实效果 */
  spaceVisibility?: "public" | "private";
};

/**
 * 空间 owner 的文章级操作（最小可用版）：
 * 编辑入口、一键切换公开/私密、分享链接入口、删除（二次确认）。
 * 所有变更后 router.refresh()，让服务端重新按最新可见性渲染。
 */
export function OwnerActions({ post, spaceVisibility }: OwnerActionsProps) {
  const router = useRouter();
  const [pending, setPending] = React.useState<null | "visibility" | "delete">(null);

  const isDraft = post.status === "draft";
  const isPrivate = post.visibility === "private";
  const spaceIsPrivate = spaceVisibility === "private";
  const base = `/${post.spaceSlug}/posts/${post.slug}`;

  async function toggleVisibility() {
    if (isDraft || pending) return;
    setPending("visibility");
    try {
      const token = await ensureCsrfToken();
      await api.patch(
        `/posts/${post.id}/visibility`,
        { visibility: isPrivate ? "public" : "private" },
        { headers: { [CSRF_HEADER]: token } },
      );
      // 私密空间里的公开文章仍被空间闸门按住，不能谎称“已公开”
      toast.success(
        isPrivate
          ? spaceIsPrivate
            ? "已标记为公开（空间是私密的，访客暂时看不到）"
            : "已切换为公开"
          : "已切换为私密",
      );
      router.refresh();
    } catch (error) {
      toast.error(toErrorMessage(error, "切换可见性失败"));
    } finally {
      setPending(null);
    }
  }

  async function removePost() {
    setPending("delete");
    try {
      const token = await ensureCsrfToken();
      await api.delete(`/posts/${post.id}`, { headers: { [CSRF_HEADER]: token } });
      toast.success("文章已删除");
      router.push(`/${post.spaceSlug}`);
      router.refresh();
    } catch (error) {
      toast.error(toErrorMessage(error, "删除失败"));
      setPending(null);
    }
  }

  return (
    <section
      aria-label="文章操作"
      className="flex shrink-0 items-center gap-0.5 rounded-full border border-border/60 bg-card/70 p-0.5 shadow-xs backdrop-blur-sm"
    >
      <span className="sr-only">文章操作</span>
      <Button
        asChild
        variant="ghost"
        size="icon-sm"
        className="rounded-full text-muted-foreground hover:text-foreground"
      >
        <Link href={`${base}/edit`} aria-label="编辑文章" title="编辑">
          <PencilIcon className="size-4" aria-hidden />
        </Link>
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="rounded-full text-muted-foreground hover:text-foreground"
        onClick={() => void toggleVisibility()}
        aria-label={isPrivate ? "设为公开" : "设为私密"}
        disabled={isDraft || pending !== null}
        title={
          isDraft
            ? "草稿不能切换可见性，请先发布"
            : isPrivate
              ? spaceIsPrivate
                ? "设为公开（所在空间私密，访客仍不可达）"
                : "设为公开"
              : "设为私密"
        }
      >
        {pending === "visibility" ? (
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
        ) : isPrivate ? (
          <EyeIcon className="size-4" aria-hidden />
        ) : (
          <EyeOffIcon className="size-4" aria-hidden />
        )}
      </Button>

      <Button
        asChild
        variant="ghost"
        size="icon-sm"
        className="rounded-full text-muted-foreground hover:text-foreground"
      >
        <Link href={`${base}/share`} aria-label="分享链接" title="分享链接">
          <Share2Icon className="size-4" aria-hidden />
        </Link>
      </Button>

      <span aria-hidden className="mx-0.5 h-4 w-px bg-border/80" />

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label="删除文章"
            title="删除"
            disabled={pending !== null}
          >
            <Trash2Icon className="size-4" aria-hidden />
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent className="glass-panel">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-serif">删除《{post.title}》？</AlertDialogTitle>
            <AlertDialogDescription>
              文章、标签关联与分享链接会一起删除，且无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending === "delete"}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={pending === "delete"}
              onClick={(event) => {
                event.preventDefault();
                void removePost();
              }}
            >
              {pending === "delete" ? "删除中…" : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
