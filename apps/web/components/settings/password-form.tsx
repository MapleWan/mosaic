"use client";

import * as React from "react";
import { AlertCircleIcon, KeyRoundIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toErrorMessage } from "@/lib/api/client";
import { changePassword } from "@/lib/api/settings";

type FieldErrors = {
  currentPassword?: string;
  newPassword?: string;
  confirmPassword?: string;
};

/** 修改密码：前端先校验一致性与长度，成功后提示其它会话已失效。 */
export function PasswordForm() {
  const id = React.useId();
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    if (!currentPassword) next.currentPassword = "请输入当前密码";
    if (!newPassword) {
      next.newPassword = "请输入新密码";
    } else if (newPassword.length < 8) {
      next.newPassword = "新密码至少 8 位";
    } else if (newPassword === currentPassword) {
      next.newPassword = "新密码不能与当前密码相同";
    }
    if (!confirmPassword) {
      next.confirmPassword = "请再次输入新密码";
    } else if (confirmPassword !== newPassword) {
      next.confirmPassword = "两次输入的新密码不一致";
    }
    return next;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    try {
      await changePassword({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setErrors({});
      toast.success("密码已更新", {
        description: "其它设备上的登录会话已失效，需要用新密码重新登录。",
      });
    } catch (err) {
      const message = toErrorMessage(err, "修改失败，请稍后重试");
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="glass-panel space-y-4 p-5 sm:p-6"
      aria-labelledby={`${id}-heading`}
      noValidate
    >
      <div>
        <h2
          id={`${id}-heading`}
          className="flex items-center gap-2 font-serif text-lg font-medium tracking-tight"
        >
          <KeyRoundIcon className="size-4 text-muted-foreground" aria-hidden />
          修改密码
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          修改后，其它设备上的会话会立即失效；当前浏览器保持登录。
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-current`}>当前密码</Label>
          <Input
            id={`${id}-current`}
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            aria-invalid={Boolean(errors.currentPassword)}
            aria-describedby={errors.currentPassword ? `${id}-current-error` : undefined}
          />
          {errors.currentPassword && (
            <p id={`${id}-current-error`} className="text-xs text-destructive">
              {errors.currentPassword}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-new`}>新密码</Label>
          <Input
            id={`${id}-new`}
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            aria-invalid={Boolean(errors.newPassword)}
            aria-describedby={`${id}-new-hint`}
            placeholder="至少 8 位"
          />
          <p
            id={`${id}-new-hint`}
            className={
              errors.newPassword ? "text-xs text-destructive" : "text-xs text-muted-foreground"
            }
          >
            {errors.newPassword ?? "建议混合大小写与数字"}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-confirm`}>确认新密码</Label>
          <Input
            id={`${id}-confirm`}
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            aria-invalid={Boolean(errors.confirmPassword)}
            aria-describedby={errors.confirmPassword ? `${id}-confirm-error` : undefined}
          />
          {errors.confirmPassword && (
            <p id={`${id}-confirm-error`} className="text-xs text-destructive">
              {errors.confirmPassword}
            </p>
          )}
        </div>
      </div>

      {formError && (
        <p role="alert" className="flex items-start gap-1.5 text-sm leading-relaxed text-destructive">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {formError}
        </p>
      )}

      <div className="flex justify-end border-t border-border/60 pt-4">
        <Button type="submit" size="sm" className="rounded-full" disabled={saving}>
          {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : <KeyRoundIcon aria-hidden />}
          {saving ? "更新中…" : "更新密码"}
        </Button>
      </div>
    </form>
  );
}
