"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiPath, toErrorMessage } from "@/lib/api/client";

export function ExportPostsButton({ spaceId, slug }: { spaceId: string; slug: string }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const response = await fetch(apiPath(`/spaces/${encodeURIComponent(spaceId)}/export`), {
        cache: "no-store",
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/zip")) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.message || "导出失败，请稍后重试");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${slug}-posts.zip`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      toast.success("已导出全部文章，包含草稿和私密文章");
    } catch (error) {
      toast.error(toErrorMessage(error, "导出失败，请稍后重试"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={download}
      title="导出全部 Markdown 文章，含草稿和私密文章，包含站内图片和封面"
    >
      {busy ? <Loader2 className="animate-spin" /> : <Download />}
      {busy ? "正在导出…" : "导出文章"}
    </Button>
  );
}
