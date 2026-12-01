import type { Metadata } from "next";
import Link from "next/link";
import { ImagesIcon, SettingsIcon } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { AboutForm } from "@/components/settings/about-form";
import { PasswordForm } from "@/components/settings/password-form";
import { SettingsNav } from "@/components/settings/settings-nav";
import { SiteProfileForm } from "@/components/settings/site-profile-form";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { AboutProfileDto } from "@/lib/api/settings";
import type { SiteSettingsDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "站点设置",
  description: "维护站点信息、关于页与登录密码。",
  robots: { index: false, follow: false },
};

export default async function SettingsPage() {
  const access = await requireAdmin("/settings");
  if (!access.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={access.error}
          title="站点设置暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref="/settings"
        />
      </div>
    );
  }

  const [settingsResult, aboutResult] = await Promise.all([
    attempt(apiGet<SiteSettingsDto>("/settings")),
    attempt(apiGet<AboutProfileDto>("/about")),
  ]);

  if (!settingsResult.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={settingsResult.error}
          title="站点设置暂时打不开"
          description="设置接口不可用，请确认后端服务后重试。"
          retryHref="/settings"
        />
      </div>
    );
  }

  const settings = settingsResult.data;
  const aboutMd = aboutResult.ok ? aboutResult.data.aboutMd : (settings.aboutMd ?? "");

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-12">
      <header className="glass-panel mb-6 flex flex-col gap-5 p-6 sm:flex-row sm:items-end sm:justify-between sm:p-8">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
            <SettingsIcon className="size-3.5" aria-hidden />
            Settings
          </p>
          <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
            站点设置
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            站点信息、关于页与密码分开保存，互不影响；所有变更只对站长开放。
          </p>
        </div>

        <Button asChild variant="outline" size="sm" className="rounded-full self-start sm:self-auto">
          <Link href="/images">
            <ImagesIcon aria-hidden />
            图片库
          </Link>
        </Button>
      </header>

      <div className="mb-6">
        <SettingsNav />
      </div>

      {!aboutResult.ok && (
        <p className="mb-6 rounded-[var(--radius-lg)] border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
          关于页接口暂不可用，以下内容来自站点设置，保存时会重新校验。
        </p>
      )}

      <div className="space-y-6">
        <SiteProfileForm initial={settings} />
        <AboutForm initialMd={aboutMd} />
        <PasswordForm />
      </div>

      <footer className="mt-8 text-center text-xs text-muted-foreground">
        设置保存后立即生效，页面数据由服务端重新校验。
      </footer>
    </div>
  );
}
