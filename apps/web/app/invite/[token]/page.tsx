import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeftIcon, MailCheckIcon, TriangleAlertIcon } from "lucide-react";

import { AcceptInviteForm } from "@/components/auth/accept-invite-form";
import { attempt, getInviteInfo, getSiteSettingsSafe, getViewerSafe } from "@/lib/api/public";
import { pageMetadata } from "@/lib/seo";

type InvitePageProps = {
  params: Promise<{ token: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettingsSafe();
  return pageMetadata({
    title: "接受邀请",
    description: "使用管理员发出的邀请链接创建你的写作账号。",
    path: "/invite",
    siteName: settings.siteTitle?.trim() || "Mosaic",
    noindex: true,
  });
}

export default async function InvitePage({ params }: InvitePageProps) {
  const { token } = await params;
  const viewer = await getViewerSafe();

  // 已登录直接回首页，不必重复注册
  if (viewer.authenticated) redirect("/");

  const infoResult = await attempt(getInviteInfo(token));
  const valid = infoResult.ok && infoResult.data.valid;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col px-4 py-14 sm:px-6 sm:py-20">
      <Link
        href="/"
        className="inline-flex items-center gap-1 self-start rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChevronLeftIcon className="size-3.5" aria-hidden />
        回到首页
      </Link>

      <div className="glass-panel mt-4 p-6 sm:p-8">
        <span
          aria-hidden
          className="grid size-11 place-items-center rounded-full bg-accent text-accent-foreground"
        >
          <MailCheckIcon className="size-5" />
        </span>

        <h1 className="mt-4 font-serif text-2xl font-semibold tracking-tight">创建账号</h1>

        {!infoResult.ok ? (
          <p className="mt-4 flex items-start gap-2 rounded-[var(--radius-lg)] border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            无法连接服务器校验邀请链接，请稍后刷新重试。
          </p>
        ) : !valid ? (
          <div className="mt-4">
            <p className="flex items-start gap-2 rounded-[var(--radius-lg)] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs leading-relaxed text-destructive">
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              这个邀请链接无效、已过期或已被使用。请联系管理员重新获取一个。
            </p>
            <Link
              href="/login"
              className="mt-4 inline-block text-sm underline decoration-primary/40 underline-offset-4"
            >
              已有账号？去登录
            </Link>
          </div>
        ) : (
          <>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              你收到了写作邀请。设置用户名与密码即可创建账号，系统会自动为你准备一个个人空间。
            </p>
            <div className="mt-6">
              <AcceptInviteForm token={token} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
