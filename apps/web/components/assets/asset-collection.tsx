import { redirect } from "next/navigation";
import {
  AssetListQuerySchema,
  type AssetDto,
  type AssetStatsDto,
  type Paginated,
} from "@maple/shared";

import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import { cn } from "@/lib/utils";
import { AssetList } from "./asset-list";
import { assetListHref, assetParams, SECTION_PATH, type AssetSection } from "./asset-query";
import { AssetStats } from "./asset-stats";
import { AssetsHeader } from "./assets-header";

export type AssetPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const DESCRIPTIONS = {
  inbox: "确认新记忆，通过 mosaic CLI 同步生效资产。",
  memory: "按类别和作用域整理记忆，把值得长期遵守的经验晋升为规则。",
  rule: "管理编码约定，生效的规则会通过 mosaic CLI 同步到编码助手。",
  skill: "导入包含 SKILL.md 的压缩包或文件夹，打开技能即可编辑文件、查看版本。",
};

export async function AssetCollection({
  section,
  searchParams,
}: AssetPageProps & { section: AssetSection }) {
  const params = await searchParams;
  const inbox = section === "inbox";
  const schema = AssetListQuerySchema.shape;
  const page = schema.page.safeParse(params.page).data ?? 1;
  const filters = {
    category: inbox || section === "memory" ? schema.category.safeParse(params.category).data : undefined,
    scope: schema.scope.safeParse(params.scope).data,
    status: inbox ? undefined : schema.status.safeParse(params.status).data,
  };
  const href = assetListHref(section, filters, page);
  const access = await requireUser(href);
  if (!access.ok) {
    return <PageError error={access.error} title="资产暂时打不开" retryHref={href} />;
  }

  const query = assetParams(filters, page);
  query.set("page", String(page));
  query.set("pageSize", "20");
  const path = inbox ? "/assets/inbox" : SECTION_PATH[section];
  const [result, stats] = await Promise.all([
    attempt(apiGet<Paginated<AssetDto>>(`${path}?${query}`)),
    inbox ? attempt(apiGet<AssetStatsDto>("/assets/stats")) : null,
  ]);
  if (!result.ok) {
    return <PageError error={result.error} title="资产列表暂时打不开" retryHref={href} />;
  }

  // 处理或删除末页最后一条后，回到仍有内容的最后一页，保留原筛选。
  const lastPage = Math.max(1, result.data.totalPages);
  if (page > lastPage) redirect(assetListHref(section, filters, lastPage));

  return (
    <>
      <AssetsHeader description={DESCRIPTIONS[section]} />
      <div
        className={cn(
          "grid grid-cols-1 items-start gap-4",
          stats?.ok && "lg:grid-cols-[minmax(0,1fr)_19rem] lg:gap-6",
        )}
      >
        {stats?.ok && <AssetStats stats={stats.data} />}
        <AssetList key={href} section={section} filters={filters} data={result.data} />
      </div>
    </>
  );
}
