"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { KeyRoundIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ApiClientError,
  CSRF_HEADER,
  api,
  ensureCsrfToken,
  toErrorMessage,
} from "@/lib/api/client";

function unlockErrorText(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.status === 410) return "链接已过期，无法再解锁。";
    if (error.status === 404) return "链接无效或已撤销。";
    if (error.status === 401 || error.status === 403) return "密码不正确，请重试。";
    if (error.status === 429) return "尝试次数过多，请稍后再试。";
    if (error.code === "NETWORK_ERROR") return "无法连接服务器，请稍后重试。";
  }
  return toErrorMessage(error, "解锁失败，请稍后重试");
}

/** 分享密码解锁：成功后刷新服务端组件，由 API 的分享会话 Cookie 接管 */
export function UnlockForm({ token }: { token: string }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (!password) {
      setError("请输入分享密码。");
      return;
    }

    setPending(true);
    setError(null);

    try {
      const csrf = await ensureCsrfToken();
      await api.post(
        `/share/${encodeURIComponent(token)}/unlock`,
        { password },
        { headers: { [CSRF_HEADER]: csrf } },
      );
      router.refresh();
    } catch (err) {
      setError(unlockErrorText(err));
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="share-password">分享密码</Label>
        <Input
          id="share-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          disabled={pending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "share-password-error" : undefined}
          placeholder="输入站长提供的密码"
          className="h-11 rounded-full border-border/70 bg-card/60 px-4"
        />
      </div>

      {error && (
        <p
          id="share-password-error"
          role="alert"
          className="flex items-start gap-2 rounded-[var(--radius-lg)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
        >
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      <Button type="submit" className="rounded-full" disabled={pending}>
        {pending ? (
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
        ) : (
          <KeyRoundIcon className="size-4" aria-hidden />
        )}
        {pending ? "解锁中…" : "解锁阅读"}
      </Button>
    </form>
  );
}
