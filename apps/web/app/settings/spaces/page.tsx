import type { Metadata } from "next";

import { PageError } from "@/components/layout/page-error";
import { SettingsHeader } from "@/components/settings/settings-header";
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
      <PageError
        error={access.error}
        title="空间管理暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/settings/spaces"
      />
    );
  }

  const spacesResult = await attempt(apiGet<SpaceDto[]>("/spaces?mine=true"));

  return (
    <>
      <SettingsHeader
        eyebrow="Settings / Spaces"
        title="空间管理"
        description="空间决定文章的组织与导航顺序；私有空间只有登录后才能访问。"
      />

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
    </>
  );
}
