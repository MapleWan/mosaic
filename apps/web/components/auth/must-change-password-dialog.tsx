"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { KeyRoundIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { changePassword } from "@/lib/api/settings";

type MustChangePasswordDialogProps = {
  /** true = 当前密码是管理员重置后发的临时密码，改完才放行 */
  required: boolean;
};

/**
 * 强制改密弹窗：管理员在后台重置密码后，用户拿到的是临时密码。
 *
 * 这个弹窗**不提供关闭路径**——没有关闭按钮、遮罩点击不关、Esc 不关，
 * 只能提交一次成功的改密才能消失（成功后 router.refresh() 拉到的 viewer
 * 里 mustChangePassword 变为 false，弹窗随之关闭）。
 */
export function MustChangePasswordDialog({ required }: MustChangePasswordDialogProps) {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    setError(null);

    if (!currentPassword) {
      setError("请输入管理员发给你的临时密码。");
      return;
    }
    if (newPassword.length < 8) {
      setError("新密码至少 8 位。");
      return;
    }
    if (newPassword === currentPassword) {
      setError("新密码不能与临时密码相同。");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致。");
      return;
    }

    setPending(true);
    try {
      await changePassword({ currentPassword, newPassword });
      toast.success("密码已更新", {
        description: "以后请用这个新密码登录。",
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      // 重新拉取 viewer：mustChangePassword 归零后弹窗自动关闭
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "修改失败，请稍后重试";
      setError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  }

  if (!required) return null;

  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-md"
        // 三道封堵：Esc、遮罩点击、交互区外点击都不允许关闭
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRoundIcon className="size-4" aria-hidden />
            请设置你的新密码
          </DialogTitle>
          <DialogDescription>
            你的密码刚被管理员重置，现在用的是临时密码。请设置一个只有你自己知道的新密码，
            完成前这个窗口无法关闭。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="must-change-current">临时密码</Label>
            <PasswordInput
              id="must-change-current"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              disabled={pending}
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="must-change-new">新密码</Label>
            <PasswordInput
              id="must-change-new"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              disabled={pending}
              required
            />
            <p className="text-xs text-muted-foreground">至少 8 位，建议混合大小写与数字</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="must-change-confirm">确认新密码</Label>
            <PasswordInput
              id="must-change-confirm"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              disabled={pending}
              required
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

          <Button type="submit" className="rounded-full" disabled={pending}>
            {pending ? (
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
            ) : (
              <KeyRoundIcon className="size-4" aria-hidden />
            )}
            {pending ? "提交中…" : "设置新密码"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
