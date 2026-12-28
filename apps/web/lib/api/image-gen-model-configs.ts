/**
 * 用户级文生图模型配置的浏览器端接口。
 *
 * - GET /image-gen-model-configs：自己的配置列表
 * - POST /image-gen-model-configs：新增一个或多个模型（共享同一份供应商 + 地址 + Key）
 * - POST /image-gen-model-configs/test：向上游真实生成一张图，验证模型真的可用（不落库，消耗一次生图额度）
 * - PATCH /image-gen-model-configs/:id：只提交显式修改的字段（PATCH 语义，一次只改一条）
 * - DELETE /image-gen-model-configs/:id：删除
 *
 * API Key 一律明文提交、绝不回显；读取接口返回的只有 hasApiKey / apiKeyHint。
 */
import type {
  CreateImageGenModelConfigInput,
  ImageGenModelConfigDto,
  ImageGenModelConfigListDto,
  ImageGenModelTestInput,
  ImageGenModelTestResultDto,
  UpdateImageGenModelConfigInput,
} from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

export async function listImageGenModelConfigs(): Promise<ImageGenModelConfigListDto> {
  return api.get<ImageGenModelConfigListDto>("/image-gen-model-configs");
}

/** 新增一个或多个模型：返回本次落库的全部配置 */
export async function createImageGenModelConfigs(
  input: CreateImageGenModelConfigInput,
): Promise<ImageGenModelConfigListDto> {
  const token = await ensureCsrfToken();
  return api.post<ImageGenModelConfigListDto>("/image-gen-model-configs", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

export async function updateImageGenModelConfig(
  id: string,
  input: UpdateImageGenModelConfigInput,
): Promise<ImageGenModelConfigDto> {
  const token = await ensureCsrfToken();
  return api.patch<ImageGenModelConfigDto>(
    `/image-gen-model-configs/${encodeURIComponent(id)}`,
    input,
    {
      headers: token ? { [CSRF_HEADER]: token } : {},
    },
  );
}

export async function deleteImageGenModelConfig(id: string): Promise<void> {
  const token = await ensureCsrfToken();
  await api.delete<void>(`/image-gen-model-configs/${encodeURIComponent(id)}`, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}

/**
 * 测试模型是否真的可用（真实生成一张图，消耗一次生图额度）。
 *
 * 上游失败一律以 ok=false 返回 200，界面要展示的是「为什么失败」；
 * 只有入参非法（内网地址 / 缺 Key / configId 越权）才会抛 ApiClientError。
 * apiKey 可省略：传 configId 让服务端回退到已保存的密文。
 */
export async function testImageGenModelConfig(
  input: ImageGenModelTestInput,
): Promise<ImageGenModelTestResultDto> {
  const token = await ensureCsrfToken();
  return api.post<ImageGenModelTestResultDto>("/image-gen-model-configs/test", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}