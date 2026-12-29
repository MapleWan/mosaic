import type { Metadata } from "next";

import { AssetsHeader } from "@/components/assets/assets-header";
import { ProjectAnchorManager } from "@/components/assets/project-anchor-manager";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { ProjectAnchorDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "项目 · 资产",
  description: "管理项目锚点：改名与合并，让项目级记忆关联到正确的项目。",
  robots: { index: false, follow: false },
};

export default async function AssetsProjectsPage() {
  const access = await requireUser("/assets/projects");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="项目锚点暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/assets/projects"
      />
    );
  }

  const result = await attempt(apiGet<ProjectAnchorDto[]>("/assets/anchors"));
  if (!result.ok) {
    return (
      <PageError
        error={result.error}
        title="项目锚点列表暂时打不开"
        description="锚点接口不可用，请确认后端服务后重试。"
        retryHref="/assets/projects"
      />
    );
  }

  return (
    <>
      <AssetsHeader description="为项目锚点改名或合并重复锚点，统一管理项目下的资产。" />

      <ProjectAnchorManager initialAnchors={result.data} />
    </>
  );
}
