import type { Metadata } from "next";

import { AssetsHeader } from "@/components/assets/assets-header";
import { CliDownloadCard } from "@/components/assets/cli-download-card";
import { CliSkillDownloadCard } from "@/components/assets/cli-skill-download-card";
import { PatManager } from "@/components/assets/pat-manager";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import { getCliRelease, getSkillRelease } from "@/lib/cli-release";
import type { PatDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "令牌 · 资产",
  description: "下载 mosaic CLI 离线包与 CLI 使用技能包，并管理 mosaic CLI 使用的个人访问令牌（PAT）：创建、查看与吊销。",
  robots: { index: false, follow: false },
};

export default async function AssetsTokensPage() {
  const access = await requireUser("/assets/tokens");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="令牌管理暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/assets/tokens"
      />
    );
  }

  const result = await attempt(apiGet<PatDto[]>("/assets/tokens"));
  if (!result.ok) {
    return (
      <PageError
        error={result.error}
        title="令牌列表暂时打不开"
        description="令牌接口不可用，请确认后端服务后重试。"
        retryHref="/assets/tokens"
      />
    );
  }

  const [release, skillRelease] = await Promise.all([getCliRelease(), getSkillRelease()]);

  return (
    <>
      <AssetsHeader description="管理个人访问令牌，下载 mosaic CLI 和配套技能包。" />

      <div className="space-y-6">
        <PatManager initialTokens={result.data} />
        <CliDownloadCard release={release} />
        <CliSkillDownloadCard release={skillRelease} />
      </div>
    </>
  );
}
