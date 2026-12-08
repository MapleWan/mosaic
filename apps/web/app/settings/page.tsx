import type { Metadata } from "next";
import Link from "next/link";
import { ContactIcon } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { PasswordForm } from "@/components/settings/password-form";
import { ProfileForm } from "@/components/settings/profile-form";
import { SettingsHeader } from "@/components/settings/settings-header";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/api/admin";
import { attempt, getProfile, getSpaces } from "@/lib/api/public";

export const metadata: Metadata = {
  title: "个人资料",
  description: "维护你的显示名、简介、头像与社交链接。",
  robots: { index: false, follow: false },
};

export default async function SettingsPage() {
  const access = await requireUser("/settings");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="设置暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/settings"
      />
    );
  }

  const profileResult = await attempt(getProfile());
  if (!profileResult.ok) {
    return (
      <PageError
        error={profileResult.error}
        title="个人资料暂时打不开"
        description="资料接口不可用，请确认后端服务后重试。"
        retryHref="/settings"
      />
    );
  }

  const profile = profileResult.data;

  // 默认空间只能选自己拥有的空间；空间列表拉取失败时降级为空列表，不阻断资料编辑
  const spacesResult = await attempt(getSpaces());
  const mySpaces = spacesResult.ok ? spacesResult.data.filter((space) => space.canManage) : [];

  return (
    <>
      <SettingsHeader
        eyebrow="Settings / Profile"
        title="个人资料"
        description="这里管理你自己的显示名、简介与社交链接；站点级设置由管理员在后台维护。"
        action={
          <Button asChild variant="outline" size="sm" className="rounded-full">
            <Link href={`/u/${profile.username}`}>
              <ContactIcon aria-hidden />
              查看公开主页
            </Link>
          </Button>
        }
      />

      <div className="space-y-6">
        <ProfileForm profile={profile} spaces={mySpaces} />
        <PasswordForm />
      </div>

      <p className="mt-8 text-xs leading-relaxed text-muted-foreground">
        资料保存后立即生效，页面数据由服务端重新校验。
      </p>
    </>
  );
}
