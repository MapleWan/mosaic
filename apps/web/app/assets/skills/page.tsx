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
  title: "技能 · 资产",
  description: "导入并管理 agent 的技能包：上传 zip 或技能文件夹（含 SKILL.md），点击进入全页编辑器。",
  robots: { index: false, follow: false },
};

export default async function AssetsSkillsPage() {
  const access = await requireUser("/assets/skills");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="技能管理暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/assets/skills"
      />
    );
  }

  const result = await attempt(apiGet<Paginated<AssetDto>>("/assets/skills?page=1&pageSize=20"));
  if (!result.ok) {
    return (
      <PageError
        error={result.error}
        title="技能列表暂时打不开"
        description="资产接口不可用，请确认后端服务后重试。"
        retryHref="/assets/skills"
      />
    );
  }

  return (
    <>
      <AssetsHeader
        title="技能"
        description="技能描述 agent 在特定场景下的操作步骤与工具调用规范。生效技能通过 mosaic CLI 下发给编码助手，确保跨会话一致的行为。新建技能请上传包含 SKILL.md 的 zip 包或技能文件夹（一次一个），点击技能进入全页编辑器，可编辑主文件、附属脚本与版本历史。"
      />

      <div className="mb-6">
        <AssetsNav />
      </div>

      <AssetList type="skill" initialData={result.data} />
    </>
  );
}
