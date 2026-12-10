/**
 * 用户级 LLM 模型配置的浏览器端接口。
 *
 * - GET /llm-model-configs：自己的配置列表
 * - POST /llm-model-configs：新增一个或多个模型（共享同一份供应商 + 地址 + Key）
 * - POST /llm-model-configs/models：代理拉取供应商模型列表（不落库）
 * - POST /llm-model-configs/test：向上游发一次最小对话请求，验证模型真的可用（不落库）
 * - PATCH /llm-model-configs/:id：只提交显式修改的字段（PATCH 语义，一次只改一条）
 * - DELETE /llm-model-configs/:id：删除
 *
 * API Key 一律明文提交、绝不回显；读取接口返回的只有 hasApiKey / apiKeyHint。
 */
import type {
  CreateLlmModelConfigInput,
  LlmModelConfigDto,
  LlmModelConfigListDto,
  LlmModelListDto,
  LlmModelProbeInput,
  LlmModelTestInput,
  LlmModelTestResultDto,
  UpdateLlmModelConfigInput,
} from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

export async function listLlmModelConfigs(): Promise<LlmModelConfigListDto> {
  return api.get<LlmModelConfigListDto>("/llm-model-configs");
}

/** 新增一个或多个模型：返回本次落库的全部配置 */
export async function createLlmModelConfigs(
  input: CreateLlmModelConfigInput,
): Promise<LlmModelConfigListDto> {
  const token = await ensureCsrfToken();
  return api.post<LlmModelConfigListDto>("/llm-model-configs", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

export async function updateLlmModelConfig(
  id: string,
  input: UpdateLlmModelConfigInput,
): Promise<LlmModelConfigDto> {
  const token = await ensureCsrfToken();
  return api.patch<LlmModelConfigDto>(`/llm-model-configs/${encodeURIComponent(id)}`, input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

export async function deleteLlmModelConfig(id: string): Promise<void> {
  const token = await ensureCsrfToken();
  await api.delete<void>(`/llm-model-configs/${encodeURIComponent(id)}`, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

/**
 * 拉取供应商模型列表。
 *
 * apiKey 可省略：编辑时若未重填 Key，传入 configId 让服务端回退到已保存的密文。
 */
export async function probeLlmModels(input: LlmModelProbeInput): Promise<LlmModelListDto> {
  const token = await ensureCsrfToken();
  return api.post<LlmModelListDto>("/llm-model-configs/models", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

/**
 * 测试模型是否真的可用（发一次最小对话请求）。
 *
 * 上游失败一律以 ok=false 返回 200，界面要展示的是「为什么失败」；
 * 只有入参非法（内网地址 / 缺 Key / configId 越权）才会抛 ApiClientError。
 * apiKey 可省略：传 configId 让服务端回退到已保存的密文。
 */
export async function testLlmModelConfig(
  input: LlmModelTestInput,
): Promise<LlmModelTestResultDto> {
  const token = await ensureCsrfToken();
  return api.post<LlmModelTestResultDto>("/llm-model-configs/test", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}