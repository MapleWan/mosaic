/**
 * 用户级 embedding（向量）模型配置的浏览器端接口。
 *
 * - GET /embedding-model-configs：自己的配置列表
 * - POST /embedding-model-configs：新增一个或多个模型（共享同一份供应商 + 地址 + Key）
 * - POST /embedding-model-configs/models：代理拉取供应商模型列表（不落库）
 * - POST /embedding-model-configs/test：向上游发一次最小向量化请求，验证模型真的可用（不落库）
 * - PATCH /embedding-model-configs/:id：只提交显式修改的字段（PATCH 语义，一次只改一条）
 * - DELETE /embedding-model-configs/:id：删除
 *
 * API Key 一律明文提交、绝不回显；读取接口返回的只有 hasApiKey / apiKeyHint。
 */
import type {
  CreateEmbeddingModelConfigInput,
  EmbeddingModelConfigDto,
  EmbeddingModelConfigListDto,
  EmbeddingModelListDto,
  EmbeddingModelProbeInput,
  EmbeddingModelTestInput,
  EmbeddingModelTestResultDto,
  UpdateEmbeddingModelConfigInput,
} from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

export async function listEmbeddingModelConfigs(): Promise<EmbeddingModelConfigListDto> {
  return api.get<EmbeddingModelConfigListDto>("/embedding-model-configs");
}

/** 新增一个或多个模型：返回本次落库的全部配置 */
export async function createEmbeddingModelConfigs(
  input: CreateEmbeddingModelConfigInput,
): Promise<EmbeddingModelConfigListDto> {
  const token = await ensureCsrfToken();
  return api.post<EmbeddingModelConfigListDto>("/embedding-model-configs", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

export async function updateEmbeddingModelConfig(
  id: string,
  input: UpdateEmbeddingModelConfigInput,
): Promise<EmbeddingModelConfigDto> {
  const token = await ensureCsrfToken();
  return api.patch<EmbeddingModelConfigDto>(
    `/embedding-model-configs/${encodeURIComponent(id)}`,
    input,
    {
      headers: token ? { [CSRF_HEADER]: token } : {},
    },
  );
}

export async function deleteEmbeddingModelConfig(id: string): Promise<void> {
  const token = await ensureCsrfToken();
  await api.delete<void>(`/embedding-model-configs/${encodeURIComponent(id)}`, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

/**
 * 拉取供应商模型列表。
 *
 * apiKey 可省略：编辑时若未重填 Key，传入 configId 让服务端回退到已保存的密文。
 */
export async function probeEmbeddingModels(
  input: EmbeddingModelProbeInput,
): Promise<EmbeddingModelListDto> {
  const token = await ensureCsrfToken();
  return api.post<EmbeddingModelListDto>("/embedding-model-configs/models", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

/**
 * 测试模型是否真的可用（发一次最小向量化请求）。
 *
 * 上游失败一律以 ok=false 返回 200，界面要展示的是「为什么失败」；
 * 只有入参非法（内网地址 / 缺 Key / configId 越权）才会抛 ApiClientError。
 * apiKey 可省略：传 configId 让服务端回退到已保存的密文。
 */
export async function testEmbeddingModelConfig(
  input: EmbeddingModelTestInput,
): Promise<EmbeddingModelTestResultDto> {
  const token = await ensureCsrfToken();
  return api.post<EmbeddingModelTestResultDto>("/embedding-model-configs/test", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}
