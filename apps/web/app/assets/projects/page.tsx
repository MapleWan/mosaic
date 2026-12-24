import type { Metadata } from "next";

import { AssetsHeader } from "@/components/assets/assets-header";
import { AssetsNav } from "@/components/assets/assets-nav";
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
      <AssetsHeader
        title="项目锚点"
        description="项目锚点按 fingerprint 关联项目级记忆。同一项目在不同机器上可能产生多个锚点，这里可以改名并合并去重，被合并锚点下的资产会归入保留的目标。"
      />

      <div className="mb-6">
        <AssetsNav />
      </div>

      <ProjectAnchorManager initialAnchors={result.data} />
    </>
  );
}
