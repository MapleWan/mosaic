"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2Icon, TriangleAlertIcon, UserPlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import {
  ApiClientError,
  CSRF_HEADER,
  api,
  ensureCsrfToken,
  toErrorMessage,
} from "@/lib/api/client";
import type { AcceptInviteResultDto } from "@maple/shared";

function inviteErrorText(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.status === 404) return "邀请链接无效或已被使用。";
    if (error.status === 409) return "该用户名已被占用，请换一个。";
    if (error.status === 429) return "尝试次数过多，请几分钟后再试。";
    if (error.status === 400) return "请检查用户名与密码是否符合要求。";
    if (error.status === 403) return "请求校验失败，请刷新页面后重试。";
    if (error.code === "NETWORK_ERROR") return "无法连接服务器，请稍后重试。";
  }
  return toErrorMessage(error, "注册失败，请稍后重试");
}

type AcceptInviteFormProps = {
  token: string;
};

/**
 * 邀请注册表单：设置用户名 + 密码，提交后自动登录并跳到个人空间。
 * 用户名规则与服务端 UsernameSchema 一致（3–32 位小写字母 / 数字 / 中间单连字符）。
 */
export function AcceptInviteForm({ token }: AcceptInviteFormProps) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") ?? "").trim().toLowerCase();
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("confirm") ?? "");

    if (!username || !password) {
      setError("请填写用户名和密码。");
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(username) || username.length < 3 || username.length > 32) {
      setError("用户名仅允许小写字母、数字与连字符，长度 3–32。");
      return;
    }
    if (password.length < 8) {
      setError("密码至少 8 位。");
      return;
    }
    if (password !== confirm) {
      setError("两次输入的密码不一致。");
      return;
    }

    setPending(true);
    setError(null);

    try {
      const csrf = await ensureCsrfToken();
      const result = await api.post<AcceptInviteResultDto>(
        `/invite/${encodeURIComponent(token)}/accept`,
        { username, password },
        { headers: { [CSRF_HEADER]: csrf } },
      );
      router.push(`/${result.spaceSlug}`);
      router.refresh();
    } catch (err) {
      setError(inviteErrorText(err));
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="invite-username">用户名</Label>
        <Input
          id="invite-username"
          name="username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          disabled={pending}
          aria-invalid={error ? true : undefined}
          className="h-11 rounded-full border-border/70 bg-card/60 px-4"
        />
        <p className="text-xs text-muted-foreground">3–32 位，小写字母、数字与连字符。</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="invite-password">密码</Label>
        <PasswordInput
          id="invite-password"
          name="password"
          autoComplete="new-password"
          required
          disabled={pending}
          aria-invalid={error ? true : undefined}
          className="h-11 rounded-full border-border/70 bg-card/60 px-4"
        />
        <p className="text-xs text-muted-foreground">至少 8 位。</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="invite-confirm">确认密码</Label>
        <PasswordInput
          id="invite-confirm"
          name="confirm"
          autoComplete="new-password"
          required
          disabled={pending}
          aria-invalid={error ? true : undefined}
          className="h-11 rounded-full border-border/70 bg-card/60 px-4"
        />
      </div>

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[var(--radius-lg)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
        >
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      <Button type="submit" size="lg" className="mt-1 rounded-full" disabled={pending}>
        {pending ? (
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
        ) : (
          <UserPlusIcon className="size-4" aria-hidden />
        )}
        {pending ? "注册中…" : "创建账号并进入"}
      </Button>
    </form>
  );
}
