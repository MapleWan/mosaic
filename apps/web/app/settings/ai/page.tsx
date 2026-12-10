import type { Metadata } from "next";

import { PageError } from "@/components/layout/page-error";
import { LlmModelConfigManager } from "@/components/settings/llm-model-config-manager";
import { SettingsHeader } from "@/components/settings/settings-header";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { LlmModelConfigListDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "AI 模型",
  description: "配置你自己的 LLM 供应商、服务地址与模型。",
  robots: { index: false, follow: false },
};

export default async function AiSettingsPage() {
  const access = await requireUser("/settings/ai");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="AI 模型设置暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/settings/ai"
      />
    );
  }

  const configsResult = await attempt(
    apiGet<LlmModelConfigListDto>("/llm-model-configs"),
  );
  if (!configsResult.ok) {
    return (
      <PageError
        error={configsResult.error}
        title="模型配置列表暂时打不开"
        description="模型配置接口不可用，请确认后端服务后重试。"
        retryHref="/settings/ai"
      />
    );
  }

  return (
    <>
      <SettingsHeader
        eyebrow="Settings / AI"
        title="AI 模型"
        description="配置你自己使用的 LLM：选择供应商，填写服务地址与 API Key。配置只属于你，API Key 加密保存且不会回显。"
      />

      <LlmModelConfigManager items={configsResult.data.items} />
    </>
  );
}