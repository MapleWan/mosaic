/**
 * Mosaic REST API 客户端。
 *
 * 使用 Node 22+ 原生 fetch，PAT 通过 Authorization: Bearer 头传递。
 * 只封装 CLI 需要的 PAT 认证端点：
 *   POST /api/assets/tokens/verify
 *   GET  /api/assets/sync?project=<fingerprint>
 *   POST /api/assets/anchors
 *   GET  /api/assets/anchors（会话制端点，PAT 不可用，此处仅作降级探测）
 *   POST /api/assets/memories（adopt 逐条上传记忆，走服务端捕获闭环）
 */
import type {
  CreateProjectAnchorInput,
  MemorySaveInput,
  ProjectAnchorDto,
  SyncPayloadDto,
} from '@maple/shared';

/** POST /api/assets/memories 的响应体（服务端记忆捕获闭环结果） */
export interface MemoryCreateResponse {
  id: string;
  status: string;
  /** true = 去重命中，已合并进既有条目（未新增） */
  merged: boolean;
  /** true = 经 LLM 提炼；false = 提炼失败降级原样入库 */
  refined: boolean;
  /** 语义相似度分数（仅合并路径有值） */
  similarity: number | null;
}

/** API 层错误：携带 HTTP 状态与可读消息 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** 请求超时（毫秒） */
const REQUEST_TIMEOUT_MS = 20_000;

export class MosaicApiClient {
  private readonly baseUrl: string;

  constructor(
    serverUrl: string,
    private readonly token: string,
  ) {
    this.baseUrl = serverUrl.replace(/\/+$/, '');
  }

  /** 验证 token：PatGuard 通过即返回 { valid: true } */
  async verifyToken(): Promise<{ valid: boolean }> {
    const data = await this.request<{ valid: boolean }>(
      'POST',
      '/api/assets/tokens/verify',
    );
    return data;
  }

  /**
   * 获取 active 资产（sync 用）。
   * @param projectFingerprint 可选，传入则服务端解析为锚点并附带项目级资产
   */
  async getSyncPayload(projectFingerprint?: string): Promise<SyncPayloadDto> {
    const query = projectFingerprint
      ? `?project=${encodeURIComponent(projectFingerprint)}`
      : '';
    return this.request<SyncPayloadDto>('GET', `/api/assets/sync${query}`);
  }

  /** 获取/创建项目锚点（fingerprint 全局唯一） */
  async findOrCreateAnchor(
    input: CreateProjectAnchorInput,
  ): Promise<ProjectAnchorDto> {
    return this.request<ProjectAnchorDto>('POST', '/api/assets/anchors', input);
  }

  /**
   * 获取锚点列表。
   *
   * 注意：GET /api/assets/anchors 由 SessionGuard 保护，PAT 无法访问，
   * 服务端会返回 401。CLI 优先从 sync payload 的 anchors 字段读取，
   * 此方法仅在需要时作为补充探测，调用方需容忍失败。
   */
  async getAnchors(): Promise<ProjectAnchorDto[]> {
    return this.request<ProjectAnchorDto[]>('GET', '/api/assets/anchors');
  }

  /**
   * 创建一条记忆（adopt 导入用），走服务端完整捕获闭环：
   * 密钥检测 → LLM 提炼 → 语义去重 → pending 入库。
   *
   * ⚠️ 依赖 Phase 2 端点：POST /api/assets/memories（PatGuard 保护，
   * 背后是 AssetsService.createMemoryWithCapture）。该端点在 Phase 2 才
   * 正式定型并开放，在此之前调用会得到 404。
   */
  async createMemory(input: MemorySaveInput): Promise<MemoryCreateResponse> {
    return this.request<MemoryCreateResponse>('POST', '/api/assets/memories', input);
  }

  /* ------------------------------ 内部 ------------------------------ */

  /**
   * 统一请求入口。protected 以便 AssetsApiClient（api/assets-api.ts）复用
   * 同一套超时 / 认证 / 错误描述逻辑，不重复实现 fetch 封装。
   */
  protected async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });

      if (!res.ok) {
        throw new ApiError(res.status, await this.describeError(res));
      }

      // 204 或空响应体
      const text = await res.text();
      if (!text) {
        return undefined as T;
      }
      return JSON.parse(text) as T;
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ApiError(0, `请求超时（>${REQUEST_TIMEOUT_MS / 1000}s）：${this.baseUrl}${path}`);
      }
      const reason = err instanceof Error ? err.message : String(err);
      throw new ApiError(0, `无法连接服务器 ${this.baseUrl}：${reason}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 从错误响应中提取可读消息（对齐服务端 { message } 结构） */
  private async describeError(res: Response): Promise<string> {
    let detail = '';
    try {
      const text = await res.text();
      if (text) {
        const parsed = JSON.parse(text) as { message?: string | string[] };
        detail = Array.isArray(parsed.message)
          ? parsed.message.join('; ')
          : (parsed.message ?? '');
      }
    } catch {
      // 忽略解析失败，退回状态码文案
    }
    const fallback = `HTTP ${res.status} ${res.statusText}`.trim();
    return detail ? `${fallback} — ${detail}` : fallback;
  }
}
