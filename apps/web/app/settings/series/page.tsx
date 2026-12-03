import type { Metadata } from "next";

import { PageError } from "@/components/layout/page-error";
import { SeriesManager, type SeriesGroup } from "@/components/settings/series-manager";
import { SettingsNav } from "@/components/settings/settings-nav";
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
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={access.error}
          title="系列管理暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref="/settings/series"
        />
      </div>
    );
  }

  const spacesResult = await attempt(apiGet<SpaceDto[]>("/spaces?mine=true"));
  if (!spacesResult.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={spacesResult.error}
          title="系列管理暂时打不开"
          description="空间接口不可用，请确认后端服务后重试。"
          retryHref="/settings/series"
        />
      </div>
    );
  }

  // 系列按空间归属，写接口只有 POST/PATCH/DELETE /series，读侧仍用 /spaces/:slug/series
  const seriesResults = await Promise.all(
    spacesResult.data.map((space) => attempt(getSeries(space.slug))),
  );
  const failed = seriesResults.find((result) => !result.ok);
  if (failed && !failed.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={failed.error}
          title="系列列表暂时打不开"
          description="系列接口不可用，请确认后端服务后重试。"
          retryHref="/settings/series"
        />
      </div>
    );
  }

  const groups: SeriesGroup[] = spacesResult.data.map((space, index) => {
    const result = seriesResults[index];
    return { space, series: result && result.ok ? result.data : [] };
  });

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-12">
      <header className="mb-6">
        <p className="font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
          Settings / Series
        </p>
        <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
          系列管理
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
          系列归属空间，用来把同一主题的文章串起来；文章归属哪个系列、排第几，在编辑器里设置。
        </p>
      </header>

      <div className="mb-6">
        <SettingsNav />
      </div>

      <SeriesManager groups={groups} />
    </div>
  );
}
