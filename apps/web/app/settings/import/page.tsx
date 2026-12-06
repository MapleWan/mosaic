import type { Metadata } from "next";

import { PageError } from "@/components/layout/page-error";
import { ImportWizard } from "@/components/settings/import-wizard";
import { SettingsHeader } from "@/components/settings/settings-header";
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
      <PageError
        error={access.error}
        title="导入向导暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/settings/import"
      />
    );
  }

  const spacesResult = await attempt(apiGet<SpaceDto[]>("/spaces?mine=true"));

  return (
    <>
      <SettingsHeader
        eyebrow="Settings / Import"
        title="导入文章"
        description="从已有博客迁移：上传 Markdown，预览解析结果并勾选后批量写入，重复内容自动跳过。"
      />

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
    </>
  );
}
