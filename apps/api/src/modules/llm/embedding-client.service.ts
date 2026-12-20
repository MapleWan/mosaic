import { Injectable, Logger } from '@nestjs/common';
import { EmbeddingModelConfigService, type EmbeddingCredential } from './embedding-model-config.service.js';
import { createSafeLlmFetch, UnsafeLlmBaseUrlError } from './safe-fetch.js';

/**
 * 知识库向量列的目标维度：对齐千问 text-embedding-v3/v4 的默认输出。
 *
 * 这是索引表 `vector(1024)` 的硬约束——配置声明的维度与它不符时，
 * 语义链路整体降级（no-op / 关键词），而不是尝试写入必然失败的向量。
 */
export const KNOWLEDGE_VECTOR_DIMENSIONS = 1024;

/** 千问 /embeddings 兼容端点单次 input 条数上限 */
const EMBED_BATCH_LIMIT = 10;
/** 单批请求超时：比测试路径（30s）紧，索引管线要的是最终一致而不是快 */
const EMBED_TIMEOUT_MS = 15_000;
/** 每批最多尝试次数（失败重试 1 次） */
const EMBED_MAX_ATTEMPTS = 2;
/** 向量响应体上限：10 条 × 1024 维 float 的 JSON 约 250KB，给足冗余 */
const EMBED_MAX_RESPONSE_BYTES = 4_000_000;

/**
 * 向量化结果三态：
 * - ready：拿到与 texts 等长、维度正确的向量；
 * - unavailable：环境性不可用（无配置 / 维度不符 / SSRF 拦截），重试也没用，
 *   调用方应当降级并不再反复打上游；
 * - failed：上游或网络性失败，兜底扫描下一轮还可以重试。
 */
export type EmbeddingOutcome =
  | { status: 'ready'; modelId: string; vectors: number[][] }
  | { status: 'unavailable'; reason: string }
  | { status: 'failed'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * embedding 真实调用客户端：把「用户配置 → 明文凭据 → 上游向量」收在唯一入口。
 *
 * 安全口径与配置服务的测试路径一致：
 * - baseUrl 是不可信输入，请求必须走 createSafeLlmFetch（禁重定向 + 内网拦截）；
 * - apiKey 明文只活在本方法栈内，绝不写日志；失败信息只回传状态与摘要。
 */
@Injectable()
export class EmbeddingClientService {
  private readonly logger = new Logger(EmbeddingClientService.name);
  /** 带超时的 safe fetch；redirect:'error' 与内网判定都在其中完成 */
  private readonly safeFetch = createSafeLlmFetch({ timeoutMs: EMBED_TIMEOUT_MS });

  constructor(private readonly configs: EmbeddingModelConfigService) {}

  /**
   * 把一批文本向量化（顺序与入参对齐）。
   *
   * 超过单批上限时串行切批发请求；任何一批维度不符即整体 unavailable；
   * 任何一批在重试后仍失败即整体 failed——半份向量没有意义，调用方按 source 整组跳过即可。
   */
  async embedTexts(userId: string, texts: string[]): Promise<EmbeddingOutcome> {
    if (texts.length === 0) return { status: 'ready', modelId: '', vectors: [] };

    const credential = await this.resolveCredential(userId);
    if (!credential) {
      return { status: 'unavailable', reason: '未配置可用的向量模型（或缺少 API Key）' };
    }
    if (credential.dimensions !== KNOWLEDGE_VECTOR_DIMENSIONS) {
      return {
        status: 'unavailable',
        reason: `当前向量模型维度为 ${credential.dimensions}，知识库要求 ${KNOWLEDGE_VECTOR_DIMENSIONS} 维`,
      };
    }

    const vectors: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += EMBED_BATCH_LIMIT) {
      const batch = texts.slice(offset, offset + EMBED_BATCH_LIMIT);
      const outcome = await this.embedBatch(credential, batch);
      if (outcome.status !== 'ready') return outcome;
      vectors.push(...outcome.vectors);
    }
    return { status: 'ready', modelId: credential.modelId, vectors };
  }

  /** 当前用户默认配置指向的模型名；解不开凭据返回 null（= 无模型） */
  async currentModelId(userId: string): Promise<string | null> {
    const credential = await this.resolveCredential(userId);
    return credential?.modelId ?? null;
  }

  /** 凭据解析单独收口：解密失败等一律视为无配置（resolveForUse 内部已兜） */
  private async resolveCredential(userId: string): Promise<EmbeddingCredential | null> {
    try {
      return await this.configs.resolveForUse(userId);
    } catch (error) {
      this.logger.warn(
        `解析向量模型配置失败：user=${userId} err=${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private async embedBatch(
    credential: EmbeddingCredential,
    batch: string[],
  ): Promise<EmbeddingOutcome> {
    let lastMessage = '请求未发出';
    for (let attempt = 1; attempt <= EMBED_MAX_ATTEMPTS; attempt += 1) {
      const result = await this.embedBatchOnce(credential, batch);
      if (result.status !== 'failed') return result;
      lastMessage = result.message;
      // 只在网络/上游抖动时重试；unavailable 类问题上面已经直接返回
      if (attempt < EMBED_MAX_ATTEMPTS) {
        this.logger.warn(`向量化批次失败，重试第 ${attempt} 次：${lastMessage}`);
      }
    }
    return { status: 'failed', message: lastMessage };
  }

  private async embedBatchOnce(
    credential: EmbeddingCredential,
    batch: string[],
  ): Promise<EmbeddingOutcome> {
    let response: Response;
    try {
      response = await this.safeFetch(`${credential.baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${credential.apiKey}`,
        },
        // 刻意不下发 dimensions：多数上游不接受该参数（与测试路径同一约定）
        body: JSON.stringify({ model: credential.modelId, input: batch }),
      });
    } catch (error) {
      if (error instanceof UnsafeLlmBaseUrlError) {
        // 保存后地址被改成内网，或被重定向钓进内网：永久挡住，不是重试能解决的
        return { status: 'unavailable', reason: '向量服务地址被 SSRF 防线拦截' };
      }
      return { status: 'failed', message: '无法连接向量服务或请求超时' };
    }

    if (!response.ok) {
      const status = response.status;
      // 4xx = 地址/Key/模型名错了，重试无意义；5xx 留给下一轮兜底扫描
      if (status === 401 || status === 403 || status === 404) {
        return { status: 'unavailable', reason: `向量服务拒绝请求（${status}），请检查 API Key 与模型名` };
      }
      return { status: 'failed', message: `向量服务返回 ${status}` };
    }

    let parsed: unknown;
    try {
      const text = await response.text();
      if (text.length > EMBED_MAX_RESPONSE_BYTES) {
        return { status: 'failed', message: '向量服务响应过大' };
      }
      parsed = JSON.parse(text);
    } catch {
      return { status: 'failed', message: '向量服务返回的不是合法 JSON' };
    }

    if (!isRecord(parsed) || !Array.isArray(parsed.data)) {
      return { status: 'failed', message: '向量服务响应结构不符合 OpenAI 规范' };
    }

    // 按 index 归位：上游理论上保序，但规范允许乱序，这里不赌
    const ordered: number[][] | null[] = new Array(batch.length).fill(null);
    for (const item of parsed.data) {
      if (!isRecord(item) || !Array.isArray(item.embedding)) continue;
      const index = typeof item.index === 'number' ? item.index : null;
      if (index === null || index < 0 || index >= batch.length) continue;
      if (!item.embedding.every((value) => typeof value === 'number' && Number.isFinite(value))) {
        return { status: 'failed', message: '向量服务返回了非数值分量' };
      }
      ordered[index] = item.embedding as number[];
    }
    const vectors = ordered.filter((item): item is number[] => item !== null);
    if (vectors.length !== batch.length) {
      return { status: 'failed', message: '向量服务返回的条数与请求不符' };
    }
    if (vectors.some((vector) => vector.length !== KNOWLEDGE_VECTOR_DIMENSIONS)) {
      return {
        status: 'unavailable',
        reason: `向量模型实际返回 ${vectors[0]?.length ?? 0} 维，知识库要求 ${KNOWLEDGE_VECTOR_DIMENSIONS} 维`,
      };
    }
    return { status: 'ready', modelId: credential.modelId, vectors };
  }
}
