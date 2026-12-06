"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LinkIcon,
  Loader2Icon,
  Link2OffIcon,
  LockIcon,
  RefreshCwIcon,
  ShieldOffIcon,
  UnlockIcon,
} from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toErrorMessage } from "@/lib/api/client";
import { createPostShare, getPostShare, revokePostShare } from "@/lib/api/share";
import type { ShareDto } from "@maple/shared";

// 默认 7 天（与下拉首项一致）：不想对外长期可达才是常态，“永久有效”要显式选。
const EXPIRY_OPTIONS = [
  { value: "7", label: "7 天" },
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "never", label: "永久有效" },
] as const;

type ExpiryValue = (typeof EXPIRY_OPTIONS)[number]["value"];

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** 从完整 URL 里取 path，便于在当前域名下打开（API 的 SITE_URL 可能与本地端口不同） */
function sharePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

type ShareManagerProps = {
  postId: string;
  postTitle: string;
  spaceSlug: string;
  postSlug: string;
};

/**
 * 分享链接管理：
 * - 每篇文章最多一个有效链接，生成新链接会撤销旧链接；
 * - 密码可选（留空即无密码），有效期默认 7 天，可选 30/90 天或永久；
 * - 撤销幂等，撤销后展示空状态，可随时重新生成。
 */
export function ShareManager({ postId, postTitle, spaceSlug, postSlug }: ShareManagerProps) {
  const id = React.useId();

  const [share, setShare] = React.useState<ShareDto | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const [password, setPassword] = React.useState("");
  const [expiry, setExpiry] = React.useState<ExpiryValue>("7");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [createdNow, setCreatedNow] = React.useState(false);

  const [revoking, setRevoking] = React.useState(false);
  const [revokeError, setRevokeError] = React.useState<string | null>(null);
  const [revokedNow, setRevokedNow] = React.useState(false);

  const postHref = `/${encodeURIComponent(spaceSlug)}/posts/${encodeURIComponent(postSlug)}`;

  const load = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setShare(await getPostShare(postId));
      setRevokedNow(false);
    } catch (err) {
      setLoadError(toErrorMessage(err, "分享状态加载失败"));
    } finally {
      setLoading(false);
    }
  }, [postId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  function validate(): string | null {
    if (password && password.length < 4) return "密码至少 4 位，或留空表示无密码";
    if (password.length > 100) return "密码最多 100 个字符";
    return null;
  }

  async function generate() {
    const validation = validate();
    if (validation) {
      setFormError(validation);
      return;
    }

    setCreating(true);
    setFormError(null);
    try {
      const next = await createPostShare(postId, {
        ...(password ? { password } : {}),
        ...(expiry === "never" ? {} : { expiresInDays: Number(expiry) }),
      });
      setShare(next);
      setCreatedNow(true);
      setRevokedNow(false);
      setPassword("");
      toast.success("分享链接已生成", {
        description: next.hasPassword ? "访问者需要输入密码" : "无密码，拿到链接即可访问",
      });
    } catch (err) {
      const message = toErrorMessage(err, "生成失败，请稍后重试");
      setFormError(message);
      toast.error(message);
    } finally {
      setCreating(false);
    }
  }

  async function revoke() {
    setRevoking(true);
    setRevokeError(null);
    try {
      await revokePostShare(postId);
      setShare(null);
      setCreatedNow(false);
      setRevokedNow(true);
      toast.success("分享链接已撤销");
    } catch (err) {
      const message = toErrorMessage(err, "撤销失败，请稍后重试");
      setRevokeError(message);
      toast.error(message);
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* 当前分享状态 */}
      <section aria-labelledby={`${id}-current-heading`} className="glass-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2
              id={`${id}-current-heading`}
              className="font-serif text-lg font-medium tracking-tight"
            >
              当前分享
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              拿到链接的人可经分享页阅读正文；私密文章或私密空间里的文章建议设置密码。
            </p>
          </div>
          {loading ? (
            <Badge variant="secondary">加载中</Badge>
          ) : share ? (
            <Badge variant="secondary">
              <CheckCircle2Icon aria-hidden />
              有效
            </Badge>
          ) : (
            <Badge variant="outline">
              <Link2OffIcon aria-hidden />
              {revokedNow ? "已撤销" : "暂无链接"}
            </Badge>
          )}
        </div>

        {loadError ? (
          <div className="mt-4 space-y-2">
            <p role="alert" className="text-sm text-destructive">
              {loadError}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
              重试
            </Button>
          </div>
        ) : loading ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            正在读取分享设置…
          </p>
        ) : share ? (
          <div className="mt-4 space-y-4">
            {createdNow && (
              <p className="flex items-start gap-2 rounded-[var(--radius-md)] border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
                <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                新链接已生成，旧链接已经失效。
              </p>
            )}

            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">生成时间</dt>
                <dd className="mt-0.5 font-mono">{formatDateTime(share.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">密码</dt>
                <dd className="mt-0.5 flex items-center gap-1">
                  {share.hasPassword ? (
                    <>
                      <LockIcon className="size-3.5" aria-hidden />
                      需要密码
                    </>
                  ) : (
                    <>
                      <UnlockIcon className="size-3.5" aria-hidden />
                      无密码
                    </>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">过期时间</dt>
                <dd className="mt-0.5 flex items-center gap-1 font-mono">
                  <CalendarClockIcon className="size-3.5" aria-hidden />
                  {share.expiresAt ? formatDateTime(share.expiresAt) : "永久"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">状态</dt>
                <dd className="mt-0.5 text-emerald-700 dark:text-emerald-300">有效</dd>
              </div>
            </dl>

            <div className="space-y-2">
              <p className="break-all rounded-[var(--radius-md)] border border-border/70 bg-muted/40 px-3 py-2 font-mono text-xs">
                {share.url}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton
                  value={share.url}
                  label="复制分享链接"
                  successMessage="分享链接已复制"
                  className="[&>button]:rounded-full"
                />
                <Button asChild variant="outline" size="sm" className="rounded-full">
                  <a href={sharePath(share.url)} target="_blank" rel="noreferrer noopener">
                    <ExternalLinkIcon aria-hidden />
                    打开分享页
                  </a>
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="rounded-full"
                      disabled={revoking}
                    >
                      <ShieldOffIcon aria-hidden />
                      撤销链接
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogMedia>
                        <ShieldOffIcon aria-hidden />
                      </AlertDialogMedia>
                      <AlertDialogTitle>撤销当前分享链接？</AlertDialogTitle>
                      <AlertDialogDescription>
                        撤销后，拿到链接的人将无法再访问；随时可以生成新链接。
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel disabled={revoking}>取消</AlertDialogCancel>
                      <AlertDialogAction
                        variant="destructive"
                        disabled={revoking}
                        // 不调 preventDefault：Action 的默认行为就是关闭弹窗，
                        // 拦住它会让非受控弹窗永久停在打开态；进度由按钮文案承载。
                        onClick={() => void revoke()}
                      >
                        {revoking ? "撤销中…" : "确认撤销"}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
              {revokeError && (
                <p role="alert" className="flex items-start gap-1.5 text-xs leading-relaxed text-destructive">
                  <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {revokeError}
                </p>
              )}
              <p className="text-[0.65rem] leading-relaxed text-muted-foreground">
                链接域名由服务端 SITE_URL 决定；本地调试可直接用当前域名的 <code>/s/…</code> 路径打开。
              </p>
            </div>
          </div>
        ) : (
          <p className="mt-4 rounded-[var(--radius-md)] border border-dashed border-border/80 px-3 py-4 text-center text-xs text-muted-foreground">
            {revokedNow
              ? "当前链接已撤销，需要重新生成才能继续分享。"
              : "还没有分享链接。生成后把链接和密码发给朋友即可。"}
          </p>
        )}
      </section>

      {/* 生成 / 轮换 */}
      <section aria-labelledby={`${id}-create-heading`} className="glass-panel space-y-4 p-5 sm:p-6">
        <div>
          <h2
            id={`${id}-create-heading`}
            className="flex items-center gap-2 font-serif text-lg font-medium tracking-tight"
          >
            <RefreshCwIcon className="size-4 text-muted-foreground" aria-hidden />
            {share ? "轮换为新链接" : "生成分享链接"}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {share
              ? "生成新链接会立即撤销当前链接，旧的链接和已解锁的会话全部失效。"
              : "密码可留空，有效期默认 7 天，之后随时可以撤销或轮换。"}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-password`}>访问密码（可选）</Label>
            <Input
              id={`${id}-password`}
              type="text"
              value={password}
              maxLength={100}
              autoComplete="off"
              placeholder="留空表示无密码"
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={Boolean(formError && formError.includes("密码"))}
              aria-describedby={`${id}-password-hint`}
            />
            <p id={`${id}-password-hint`} className="text-xs text-muted-foreground">
              至少 4 位；生成后无法查看，请一并保存。
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-expiry`}>有效期</Label>
            <Select
              value={expiry}
              onValueChange={(value) => setExpiry(value as ExpiryValue)}
              disabled={creating}
            >
              <SelectTrigger id={`${id}-expiry`} className="w-full" aria-label="分享有效期">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPIRY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">过期后链接返回 410，需要重新生成。</p>
          </div>
        </div>

        {formError && (
          <p role="alert" className="flex items-start gap-1.5 text-sm leading-relaxed text-destructive">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            {formError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
          <p className="text-xs text-muted-foreground">
            文章：<span className="text-foreground">{postTitle}</span>
          </p>

          {share ? (
            /* 已有链接才需要确认：这一步会立即撤销当前链接，属于破坏性操作；
               首次生成不影响任何存量数据，直接点直接生成。 */
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button type="button" size="sm" className="rounded-full" disabled={creating}>
                  {creating ? <Loader2Icon className="animate-spin" aria-hidden /> : <RefreshCwIcon aria-hidden />}
                  {creating ? "生成中…" : "生成新链接"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogMedia>
                    <LinkIcon aria-hidden />
                  </AlertDialogMedia>
                  <AlertDialogTitle>用新链接替换当前链接？</AlertDialogTitle>
                  <AlertDialogDescription>
                    当前链接会立即失效，拿到旧链接的人将无法继续访问。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={creating}>取消</AlertDialogCancel>
                  <AlertDialogAction
                    disabled={creating}
                    onClick={() => void generate()}
                  >
                    {creating ? "生成中…" : "确认替换"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              disabled={creating}
              onClick={() => void generate()}
            >
              {creating ? <Loader2Icon className="animate-spin" aria-hidden /> : <KeyRoundIcon aria-hidden />}
              {creating ? "生成中…" : "生成分享链接"}
            </Button>
          )}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="rounded-full">
          <Link href={postHref}>
            <ArrowLeftIcon aria-hidden />
            返回文章
          </Link>
        </Button>
        <Button asChild variant="ghost" size="sm" className="rounded-full">
          <Link href={`/${encodeURIComponent(spaceSlug)}`}>浏览空间</Link>
        </Button>
      </div>
    </div>
  );
}
