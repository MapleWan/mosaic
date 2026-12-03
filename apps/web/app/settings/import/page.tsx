import type { Metadata } from "next";

import { PageError } from "@/components/layout/page-error";
import { ImportWizard } from "@/components/settings/import-wizard";
import { SettingsNav } from "@/components/settings/settings-nav";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { SpaceDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "导入文章",
  description: "从 Markdown 文件批量导入文章。",
  robots: { index: false, follow: false },
};

export default async function ImportSettingsPage() {
  const access = await requireUser("/settings/import");
  if (!access.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={access.error}
          title="导入向导暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref="/settings/import"
        />
      </div>
    );
  }

  const spacesResult = await attempt(apiGet<SpaceDto[]>("/spaces?mine=true"));

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-12">
      <header className="mb-6">
        <p className="font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
          Settings / Import
        </p>
        <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
          导入文章
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
          从已有博客迁移：上传 Markdown，预览解析结果并勾选后批量写入，重复内容自动跳过。
        </p>
      </header>

      <div className="mb-6">
        <SettingsNav />
      </div>

      {spacesResult.ok ? (
        <ImportWizard spaces={spacesResult.data} />
      ) : (
        <PageError
          error={spacesResult.error}
          title="导入向导暂时打不开"
          description="空间列表接口不可用，请确认后端服务后重试。"
          retryHref="/settings/import"
        />
      )}
    </div>
  );
}
