import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SkillEditorPage } from "@/components/assets/skill-editor/skill-editor-page";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { AssetDto, AssetRevisionDto, Paginated } from "@maple/shared";

export const metadata: Metadata = {
  title: "技能编辑器 · 资产",
  description: "编辑技能的主文件、附属文件、元信息、来源与版本历史。",
  robots: { index: false, follow: false },
};

/** 版本历史的空兜底：接口失败时编辑器照常可用，只是时间线先空着 */
const EMPTY_REVISIONS: Paginated<AssetRevisionDto> = {
  items: [],
  page: 1,
  pageSize: 5,
  total: 0,
  totalPages: 0,
};

export default async function SkillEditorRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const retryHref = `/assets/skills/${id}`;

  const access = await requireUser(retryHref);
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="技能编辑器暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref={retryHref}
      />
    );
  }

  const result = await attempt(apiGet<AssetDto>(`/assets/${encodeURIComponent(id)}`));
  if (!result.ok) {
    // 不存在（或非本人资产）走 404；其余错误给可读的错误块
    if (result.error.isNotFound) notFound();
    return (
      <PageError
        error={result.error}
        title="技能详情暂时打不开"
        description="资产接口不可用，请确认后端服务后重试。"
        retryHref={retryHref}
      />
    );
  }
  if (result.data.type !== "skill") notFound();

  // 版本时间线首屏数据：失败不阻断编辑器，面板稍后可自动重试拉取
  const revisionsResult = await attempt(
    apiGet<Paginated<AssetRevisionDto>>(
      `/assets/${encodeURIComponent(id)}/revisions?page=1&pageSize=5`,
    ),
  );

  return (
    <SkillEditorPage
      initialAsset={result.data}
      initialRevisions={revisionsResult.ok ? revisionsResult.data : EMPTY_REVISIONS}
    />
  );
}
