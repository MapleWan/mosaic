import type { Metadata } from "next";

import { PageError } from "@/components/layout/page-error";
import { SettingsNav } from "@/components/settings/settings-nav";
import { SpaceManager } from "@/components/settings/space-manager";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { SpaceDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "空间管理",
  description: "创建、编辑、排序与删除空间。",
  robots: { index: false, follow: false },
};

export default async function SpacesSettingsPage() {
  const access = await requireUser("/settings/spaces");
  if (!access.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={access.error}
          title="空间管理暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref="/settings/spaces"
        />
      </div>
    );
  }

  const spacesResult = await attempt(apiGet<SpaceDto[]>("/spaces?mine=true"));

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-12">
      <header className="mb-6">
        <p className="font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
          Settings / Spaces
        </p>
        <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
          空间管理
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
          空间决定文章的组织与导航顺序；私有空间只有登录后才能访问。
        </p>
      </header>

      <div className="mb-6">
        <SettingsNav />
      </div>

      {spacesResult.ok ? (
        <SpaceManager initialSpaces={spacesResult.data} />
      ) : (
        <PageError
          error={spacesResult.error}
          title="空间列表暂时打不开"
          description="空间接口不可用，请确认后端服务后重试。"
          retryHref="/settings/spaces"
        />
      )}
    </div>
  );
}
