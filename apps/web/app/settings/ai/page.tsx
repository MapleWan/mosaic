import type { Metadata } from "next";

import { PageError } from "@/components/layout/page-error";
import { AiSettingsTabs } from "@/components/settings/ai-settings-tabs";
import { SettingsHeader } from "@/components/settings/settings-header";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { AgentBudgetSettingsDto, EmbeddingModelConfigListDto, ImageGenModelConfigListDto, LlmModelConfigListDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "AI 模型",
  description: "配置你自己的对话模型、向量模型、文生图模型与智能体 token 额度：供应商、服务地址与 API Key。",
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

  // 并行取数：向量 / 文生图 / 智能体额度接口不可用时只降级对应页签，不拖垮对话模型配置
  const [llmResult, embeddingResult, imageGenResult, budgetResult] = await Promise.all([
    attempt(apiGet<LlmModelConfigListDto>("/llm-model-configs")),
    attempt(apiGet<EmbeddingModelConfigListDto>("/embedding-model-configs")),
    attempt(apiGet<ImageGenModelConfigListDto>("/image-gen-model-configs")),
    attempt(apiGet<AgentBudgetSettingsDto>("/agent-budget")),
  ]);
  if (!llmResult.ok) {
    return (
      <PageError
        error={llmResult.error}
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
        description="配置你自己使用的对话模型、向量模型与文生图模型，以及智能体的 token 额度：选择供应商，填写服务地址与 API Key。配置只属于你，API Key 加密保存且不会回显。"
      />

      <AiSettingsTabs
        llmItems={llmResult.data.items}
        embedding={
          embeddingResult.ok
            ? { ok: true, items: embeddingResult.data.items }
            : { ok: false, message: embeddingResult.error.message }
        }
        imageGen={
          imageGenResult.ok
            ? { ok: true, items: imageGenResult.data.items }
            : { ok: false, message: imageGenResult.error.message }
        }
        budget={
          budgetResult.ok
            ? { ok: true, dto: budgetResult.data }
            : { ok: false, message: budgetResult.error.message }
        }
      />
    </>
  );
}
