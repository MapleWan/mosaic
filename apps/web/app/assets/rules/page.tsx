import type { Metadata } from "next";

import { AssetList } from "@/components/assets/asset-list";
import { AssetsHeader } from "@/components/assets/assets-header";
import { AssetsNav } from "@/components/assets/assets-nav";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { AssetDto, Paginated } from "@maple/shared";

export const metadata: Metadata = {
  title: "规则 · 资产",
  description: "管理长期生效的编码规则：由记忆晋升而来，或手动沉淀，同步给所有编码会话。",
  robots: { index: false, follow: false },
};

export default async function AssetsRulesPage() {
  const access = await requireUser("/assets/rules");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="规则管理暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/assets/rules"
      />
    );
  }

  const result = await attempt(apiGet<Paginated<AssetDto>>("/assets/rules?page=1&pageSize=20"));
  if (!result.ok) {
    return (
      <PageError
        error={result.error}
        title="规则列表暂时打不开"
        description="资产接口不可用，请确认后端服务后重试。"
        retryHref="/assets/rules"
      />
    );
  }

  return (
    <>
      <AssetsHeader
        title="规则"
        description="规则是长期生效的编码约定，通常由稳定的记忆晋升而来。生效规则会通过 mosaic CLI 注入到每一次编码会话，让 agent 始终遵循你的偏好与规范。"
      />

      <div className="mb-6">
        <AssetsNav />
      </div>

      <AssetList type="rule" initialData={result.data} />
    </>
  );
}
