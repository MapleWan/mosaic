import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeftIcon, ShieldCheckIcon } from "lucide-react";

import { LoginForm } from "@/components/auth/login-form";
import { getSiteSettingsSafe, getViewerSafe } from "@/lib/api/public";
import { pageMetadata } from "@/lib/seo";

type LoginPageProps = {
  searchParams: Promise<{ next?: string | string[] }>;
};

/** 只接受站内相对路径，避免开放重定向 */
function readNext(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettingsSafe();

  return pageMetadata({
    title: "登录",
    description: `${settings.siteTitle?.trim() || "Mosaic"} 的站长登录入口。`,
    path: "/login",
    siteName: settings.siteTitle?.trim() || "Mosaic",
    noindex: true,
  });
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { next } = await searchParams;
  const viewer = await getViewerSafe();

  // 已登录不再展示登录页
  if (viewer.authenticated) redirect("/");

  const target = readNext(next);
  const settings = await getSiteSettingsSafe();
  const siteName = settings.siteTitle?.trim() || "Mosaic";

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
          <ShieldCheckIcon className="size-5" />
        </span>

        <h1 className="mt-4 font-serif text-2xl font-semibold tracking-tight">站长登录</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          {siteName} 是单账号站点。登录后可以查看私密文章、管理可见性与生成分享链接。
        </p>

        <div className="mt-6">
          <LoginForm next={target} />
        </div>
      </div>

      <p className="mt-6 text-center text-xs text-muted-foreground">
        访客不需要登录，所有公开文章都可以直接阅读。
      </p>
    </div>
  );
}
