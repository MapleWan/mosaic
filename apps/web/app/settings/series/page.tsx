import type { Metadata } from "next";

import { PageError } from "@/components/layout/page-error";
import { SeriesManager, type SeriesGroup } from "@/components/settings/series-manager";
import { SettingsHeader } from "@/components/settings/settings-header";
import { requireUser } from "@/lib/api/admin";
import { attempt, getSeries } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { SpaceDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "系列管理",
  description: "创建、重命名、修改 slug 与删除系列。",
  robots: { index: false, follow: false },
};

export default async function SeriesSettingsPage() {
  const access = await requireUser("/settings/series");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="系列管理暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/settings/series"
      />
    );
  }

  const spacesResult = await attempt(apiGet<SpaceDto[]>("/spaces?mine=true"));
  if (!spacesResult.ok) {
    return (
      <PageError
        error={spacesResult.error}
        title="系列管理暂时打不开"
        description="空间接口不可用，请确认后端服务后重试。"
        retryHref="/settings/series"
      />
    );
  }

  // 系列按空间归属，写接口只有 POST/PATCH/DELETE /series，读侧仍用 /spaces/:slug/series
  const seriesResults = await Promise.all(
    spacesResult.data.map((space) => attempt(getSeries(space.slug))),
  );
  const failed = seriesResults.find((result) => !result.ok);
  if (failed && !failed.ok) {
    return (
      <PageError
        error={failed.error}
        title="系列列表暂时打不开"
        description="系列接口不可用，请确认后端服务后重试。"
        retryHref="/settings/series"
      />
    );
  }

  const groups: SeriesGroup[] = spacesResult.data.map((space, index) => {
    const result = seriesResults[index];
    return { space, series: result && result.ok ? result.data : [] };
  });

  return (
    <>
      <SettingsHeader
        eyebrow="Settings / Series"
        title="系列管理"
        description="系列归属空间，用来把同一主题的文章串起来；文章归属哪个系列、排第几，在编辑器里设置。"
      />

      <SeriesManager groups={groups} />
    </>
  );
}
