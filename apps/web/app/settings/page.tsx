import type { Metadata } from "next";
import Link from "next/link";
import { ContactIcon, UserRoundIcon } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { PasswordForm } from "@/components/settings/password-form";
import { ProfileForm } from "@/components/settings/profile-form";
import { SettingsNav } from "@/components/settings/settings-nav";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/api/admin";
import { attempt, getProfile } from "@/lib/api/public";

export const metadata: Metadata = {
  title: "个人资料",
  description: "维护你的显示名、简介、头像与社交链接。",
  robots: { index: false, follow: false },
};

export default async function SettingsPage() {
  const access = await requireUser("/settings");
  if (!access.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={access.error}
          title="设置暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref="/settings"
        />
      </div>
    );
  }

  const profileResult = await attempt(getProfile());
  if (!profileResult.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={profileResult.error}
          title="个人资料暂时打不开"
          description="资料接口不可用，请确认后端服务后重试。"
          retryHref="/settings"
        />
      </div>
    );
  }

  const profile = profileResult.data;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-12">
      <header className="glass-panel mb-6 flex flex-col gap-5 p-6 sm:flex-row sm:items-end sm:justify-between sm:p-8">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
            <UserRoundIcon className="size-3.5" aria-hidden />
            Profile
          </p>
          <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
            个人资料
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            这里管理你自己的显示名、简介与社交链接；站点级设置由管理员在后台维护。
          </p>
        </div>

        <Button asChild variant="outline" size="sm" className="rounded-full self-start sm:self-auto">
          <Link href={`/u/${profile.username}`}>
            <ContactIcon aria-hidden />
            查看公开主页
          </Link>
        </Button>
      </header>

      <div className="mb-6">
        <SettingsNav />
      </div>

      <div className="space-y-6">
        <ProfileForm profile={profile} />
        <PasswordForm />
      </div>

      <footer className="mt-8 text-center text-xs text-muted-foreground">
        资料保存后立即生效，页面数据由服务端重新校验。
      </footer>
    </div>
  );
}
