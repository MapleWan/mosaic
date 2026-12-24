import type { Metadata } from "next";

import { AssetInbox } from "@/components/assets/asset-inbox";
import { AssetStats } from "@/components/assets/asset-stats";
import { AssetsHeader } from "@/components/assets/assets-header";
import { AssetsNav } from "@/components/assets/assets-nav";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { AssetDto, AssetStatsDto, Paginated } from "@maple/shared";

export const metadata: Metadata = {
  title: "资产",
  description: "策展 agent 为你捕获的记忆、规则与技能：确认收件箱、管理生效资产、同步给编码助手。",
  robots: { index: false, follow: false },
};

export default async function AssetsInboxPage() {
  const access = await requireUser("/assets");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="资产中枢暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/assets"
      />
    );
  }

  // 收件箱是主内容，必须成功；统计只是摘要，失败时静默降级不阻断策展
  const [inboxResult, statsResult] = await Promise.all([
    attempt(apiGet<Paginated<AssetDto>>("/assets/inbox?page=1&pageSize=20")),
    attempt(apiGet<AssetStatsDto>("/assets/stats")),
  ]);
  if (!inboxResult.ok) {
    return (
      <PageError
        error={inboxResult.error}
        title="收件箱暂时打不开"
        description="资产接口不可用，请确认后端服务后重试。"
        retryHref="/assets"
      />
    );
  }

  return (
    <>
      <AssetsHeader
        title="资产"
        description="agent 在你的编码会话中捕获的记忆会先进入收件箱，由你确认后沉淀为长期资产；生效的记忆、规则与技能会通过 mosaic CLI 同步回你的编码助手。"
      />

      <div className="mb-6">
        <AssetsNav />
      </div>

      <div className="space-y-6">
        {statsResult.ok ? <AssetStats stats={statsResult.data} /> : null}
        <AssetInbox initialData={inboxResult.data} />
      </div>
    </>
  );
}
