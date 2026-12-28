"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  Loader2Icon,
  PlusIcon,
} from "lucide-react";
import { toast } from "sonner";

import { EmptyState } from "@/components/post/empty-state";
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
import { createToken, getTokens, revokeToken } from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import { copyToClipboard } from "@/lib/clipboard";
import { formatDate, formatDateTime } from "@/lib/format";
import type { CreatePatResponse, PatDto } from "@maple/shared";

type PatManagerProps = {
  initialTokens: PatDto[];
};

/** 有效期选项：value 为天数字符串，"never" 表示永不过期 */
const EXPIRY_OPTIONS = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "365", label: "365 天" },
  { value: "never", label: "永不过期" },
] as const;

function expiryState(pat: PatDto): { label: string; tone: "ok" | "warn" | "muted" } {
  if (pat.revokedAt) return { label: "已吊销", tone: "muted" };
  if (!pat.expiresAt) return { label: "永不过期", tone: "ok" };
  const expires = new Date(pat.expiresAt).getTime();
  if (Number.isFinite(expires) && expires < Date.now()) return { label: "已过期", tone: "warn" };
  return { label: `有效至 ${formatDate(pat.expiresAt)}`, tone: "ok" };
}

/**
 * PAT（个人访问令牌）管理：创建 / 展示一次性明文 / 吊销。
 *
 * - 创建表单：名称 + 有效期；成功后弹出一次性完整 token（带复制），明确提示仅展示一次；
 * - 列表：名称、tokenHint、创建时间、最近使用、过期状态；
 * - 吊销走 AlertDialog 二次确认。
 *
 * 明文 token 只存在于组件内存，刷新页面即消失，符合「仅创建时返回一次」的契约。
 */
export function PatManager({ initialTokens }: PatManagerProps) {
  const router = useRouter();
  const id = React.useId();

  const [tokens, setTokens] = React.useState<PatDto[]>(initialTokens);
  const [name, setName] = React.useState("");
  const [expiry, setExpiry] = React.useState<string>("90");
  const [creating, setCreating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<CreatePatResponse | null>(null);
  const [copied, setCopied] = React.useState(false);

  const [revokeTarget, setRevokeTarget] = React.useState<PatDto | null>(null);
  const [revoking, setRevoking] = React.useState(false);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (creating || !trimmed) {
      if (!trimmed) setError("请填写令牌名称");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const result = await createToken({
        name: trimmed,
        ...(expiry === "never" ? {} : { expiresInDays: Number(expiry) }),
      });
      setCreated(result);
      setCopied(false);
      setTokens((prev) => [result.pat, ...prev]);
      setName("");
      toast.success("令牌已创建，请立即复制保存");
      router.refresh();
    } catch (err) {
      setError(toErrorMessage(err, "创建失败，请稍后重试"));
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy() {
    if (!created) return;
    const ok = await copyToClipboard(created.token);
    if (ok) {
      setCopied(true);
      toast.success("已复制到剪贴板");
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error("复制失败，请手动选中复制");
    }
  }

  async function handleRevoke() {
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    try {
      await revokeToken(revokeTarget.id);
      setTokens((prev) => prev.filter((item) => item.id !== revokeTarget.id));
      toast.success(`令牌「${revokeTarget.name}」已吊销`);
      setRevokeTarget(null);
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "吊销失败，请稍后重试"));
    } finally {
      setRevoking(false);
    }
  }

  // 主动刷新（例如从别的标签页创建后回来）
  async function refresh() {
    try {
      const list = await getTokens();
      setTokens(list);
    } catch (err) {
      toast.error(toErrorMessage(err, "刷新失败"));
    }
  }

  return (
    <div className="space-y-6">
      {/* 创建表单 */}
      <section aria-labelledby={`${id}-create`} className="glass-panel p-5 sm:p-6">
        <h2 id={`${id}-create`} className="font-serif text-lg font-medium tracking-tight">
          创建访问令牌
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          令牌（<code className="font-mono text-xs">msc_</code> 前缀）供 mosaic CLI 调用你的资产接口。明文仅在创建时展示一次，请立即复制保存。
        </p>

        <form onSubmit={handleCreate} className="mt-4 space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-name`}>名称</Label>
              <Input
                id={`${id}-name`}
                value={name}
                maxLength={100}
                placeholder="如 Claude Desktop"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-expiry`}>有效期</Label>
              <Select value={expiry} onValueChange={setExpiry} disabled={creating}>
                <SelectTrigger id={`${id}-expiry`} className="w-full sm:w-40" aria-label="有效期">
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
            </div>
            <Button type="submit" size="sm" className="rounded-full" disabled={creating}>
              {creating ? <Loader2Icon className="animate-spin" aria-hidden /> : <PlusIcon aria-hidden />}
              {creating ? "创建中…" : "创建令牌"}
            </Button>
          </div>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </form>
      </section>

      {/* 一次性明文展示 */}
      {created ? (
        <section
          aria-labelledby={`${id}-reveal`}
          className="rounded-[var(--radius-lg)] border border-amber-500/40 bg-amber-500/8 p-5"
        >
          <h2 id={`${id}-reveal`} className="flex items-center gap-2 font-serif text-base font-medium tracking-tight text-amber-700 dark:text-amber-400">
            <AlertTriangleIcon className="size-4" aria-hidden />
            请立即复制：此令牌仅展示这一次
          </h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-[var(--radius-md)] border border-border/60 bg-background/70 px-3 py-2 font-mono text-xs">
              {created.token}
            </code>
            <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={handleCopy}>
              {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
              {copied ? "已复制" : "复制"}
            </Button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-3 rounded-full"
            onClick={() => setCreated(null)}
          >
            我已保存，关闭提示
          </Button>
        </section>
      ) : null}

      {/* 令牌列表 */}
      <section aria-labelledby={`${id}-list`} className="glass-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id={`${id}-list`} className="font-serif text-lg font-medium tracking-tight">
              全部令牌
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">共 {tokens.length} 个</p>
          </div>
          <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={refresh}>
            刷新
          </Button>
        </div>

        {tokens.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon={<KeyRoundIcon className="size-5" />}
              title="还没有令牌"
              description="创建一个令牌，运行 `mosaic login` 录入即可开始同步。"
            />
          </div>
        ) : (
          <ul className="mt-4 space-y-2">
            {tokens.map((pat) => {
              const state = expiryState(pat);
              return (
                <li
                  key={pat.id}
                  className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border/70 bg-card/40 p-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="break-words font-medium">{pat.name}</span>
                      <Badge
                        variant="outline"
                        className={
                          state.tone === "warn"
                            ? "border-destructive/25 bg-destructive/12 font-normal text-destructive"
                            : state.tone === "muted"
                              ? "border-border bg-muted font-normal text-muted-foreground"
                              : "border-emerald-500/25 bg-emerald-500/12 font-normal text-emerald-600 dark:text-emerald-400"
                        }
                      >
                        {state.label}
                      </Badge>
                    </div>
                    <p className="mt-1 font-mono text-[0.7rem] text-muted-foreground">{pat.tokenHint}</p>
                    <p className="mt-1 text-[0.7rem] text-muted-foreground">
                      创建于 {formatDateTime(pat.createdAt)}
                      {pat.lastUsedAt ? ` · 最近使用 ${formatDateTime(pat.lastUsedAt)}` : " · 从未使用"}
                    </p>
                  </div>
                  <div className="shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="rounded-full text-destructive hover:text-destructive"
                      onClick={() => setRevokeTarget(pat)}
                    >
                      吊销
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 吊销确认 */}
      <AlertDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !revoking) setRevokeTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <KeyRoundIcon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>吊销「{revokeTarget?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              使用该令牌的 CLI 将立即失去访问权限，此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoking}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={revoking}
              onClick={(event) => {
                event.preventDefault();
                void handleRevoke();
              }}
            >
              {revoking ? "吊销中…" : "确认吊销"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
