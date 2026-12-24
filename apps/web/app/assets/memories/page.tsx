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
  title: "记忆 · 资产",
  description: "管理已确认的记忆：按类别、作用域与状态筛选，编辑、归档或晋升为规则。",
  robots: { index: false, follow: false },
};

export default async function AssetsMemoriesPage() {
  const access = await requireUser("/assets/memories");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="记忆管理暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/assets/memories"
      />
    );
  }

  const result = await attempt(apiGet<Paginated<AssetDto>>("/assets/memories?page=1&pageSize=20"));
  if (!result.ok) {
    return (
      <PageError
        error={result.error}
        title="记忆列表暂时打不开"
        description="资产接口不可用，请确认后端服务后重试。"
        retryHref="/assets/memories"
      />
    );
  }

  return (
    <>
      <AssetsHeader
        title="记忆"
        description="agent 沉淀下来的长期记忆，按类别（偏好 / 事实 / 经验）与作用域（用户级 / 项目级）组织。可编辑内容、归档不再需要的记忆，或把稳定的经验晋升为规则。"
      />

      <div className="mb-6">
        <AssetsNav />
      </div>

      <AssetList type="memory" initialData={result.data} />
    </>
  );
}
