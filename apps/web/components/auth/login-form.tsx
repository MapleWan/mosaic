"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2Icon, LockKeyholeIcon, TriangleAlertIcon } from "lucide-react";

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

function loginErrorText(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.status === 429) return "尝试次数过多，请几分钟后再试。";
    if (error.status === 401) return "用户名或密码不正确。";
    if (error.status === 400) return "请检查用户名与密码是否填写完整。";
    if (error.status === 403) return "请求校验失败，请刷新页面后重试。";
    if (error.code === "NETWORK_ERROR") return "无法连接服务器，请稍后重试。";
  }
  return toErrorMessage(error, "登录失败，请稍后重试");
}

type LoginFormProps = {
  /** 登录成功后的跳转目标，已在服务端校验为站内路径 */
  next: string;
};

/** 站点用户登录表单：CSRF 双提交 + 统一错误提示 */
export function LoginForm({ next }: LoginFormProps) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") ?? "").trim();
    const password = String(form.get("password") ?? "");

    if (!username || !password) {
      setError("请填写用户名和密码。");
      return;
    }

    setPending(true);
    setError(null);

    try {
      // RSC 下的 Set-Cookie 不会落到浏览器，首次变更前先自取 CSRF
      const token = await ensureCsrfToken();
      await api.post(
        "/auth/login",
        { username, password },
        { headers: { [CSRF_HEADER]: token } },
      );
      router.push(next);
      router.refresh();
    } catch (err) {
      setError(loginErrorText(err));
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="login-username">用户名</Label>
        <Input
          id="login-username"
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
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="login-password">密码</Label>
        <PasswordInput
          id="login-password"
          name="password"
          autoComplete="current-password"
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
          <LockKeyholeIcon className="size-4" aria-hidden />
        )}
        {pending ? "登录中…" : "登录"}
      </Button>

      <p className="text-center text-xs leading-relaxed text-muted-foreground">
        忘记密码？请联系管理员重置。没有账号的话，需要管理员发出邀请链接才能注册。
      </p>
    </form>
  );
}
