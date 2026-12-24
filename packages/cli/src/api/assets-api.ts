/**
 * 资产管理 API 客户端（CLI 全资产管理命令的数据层）。
 *
 * 继承 MosaicApiClient 复用同一套 fetch / 超时 / Bearer PAT / 错误描述逻辑。
 * 端点覆盖（Phase 3 Task #13）：
 *   GET    /api/assets/sync                    → listAssets（本地过滤模拟分页列表）
 *   GET    /api/assets/:id                     → getAsset
 *   POST   /api/assets                         → createAsset
 *   PATCH  /api/assets/:id                     → updateAsset（AnyAuthGuard 双通道，PAT 可用）
 *   DELETE /api/assets/:id                     → deleteAsset（AnyAuthGuard 双通道，PAT 可用）
 *   PUT    /api/assets/:id/files               → replaceFiles
 *   PATCH  /api/assets/:id/source              → updateSource
 *   GET    /api/assets/:id/revisions[/:version] → listRevisions / getRevision
 *   POST   /api/assets/:id/revisions/:version/rollback → rollback
 *   GET    /api/assets/memories/search         → searchMemories
 *   GET    /api/knowledge/search               → searchKnowledge
 *   POST   /api/assets/memories                → createMemory（捕获闭环，复用基类）
 *
 * ⚠️ listAssets 采用「sync 全量 + 本地过滤」方案：GET /assets/memories 等分页
 * 列表端点目前为 SessionGuard 专用，PAT 不可访问；sync 端点返回全部 active
 * 资产（user + project 级），数据足以支撑 CLI list。若未来需要 pending 资产
 * 列表或服务端分页，需 Phase 5 在服务端把列表端点开放为 AnyAuthGuard。
 */
import type {
  AssetDto,
  AssetRevisionDetailDto,
  AssetRevisionDto,
  AssetScope,
  AssetType,
  CreateAssetInput,
  KnowledgeSearchDto,
  MemorySaveInput,
  Paginated,
  ReplaceFilesInput,
  UpdateAssetInput,
  UpdateSourceInput,
} from '@maple/shared';
import { MosaicApiClient, type MemoryCreateResponse } from './client.js';

/* ------------------------------ 响应类型 ------------------------------ */

/** 记忆检索条目（对齐 API 端 MemorySearchResult；category 服务端可为 null） */
export interface MemorySearchItem {
  id: string;
  title: string;
  category: string | null;
  scope: string;
}

export interface MemorySearchResult {
  query: string;
  mode: 'semantic' | 'keyword';
  degradedReason: string | null;
  items: MemorySearchItem[];
}

/* ------------------------------ 入参类型 ------------------------------ */

/** listAssets 的本地过滤条件 */
export interface ListAssetsFilter {
  scope?: AssetScope;
  /** memory 类别（preference / fact / lesson）；其余类型忽略 */
  category?: string;
  /** 返回条数上限；不传则全部返回 */
  limit?: number;
}

export interface SearchMemoriesOptions {
  limit?: number;
  category?: string;
  scope?: AssetScope;
}

export interface SearchKnowledgeOptions {
  limit?: number;
  /** 收窄来源类型（post / journal / note / memory） */
  sources?: string[];
}

/* ------------------------------ 客户端 ------------------------------ */

export class AssetsApiClient extends MosaicApiClient {
  /**
   * 列出某类 active 资产（PAT 可用的唯一列表通道：GET /assets/sync 本地过滤）。
   *
   * sync 只返回 active 资产且已按 updatedAt 倒序；scope / category / limit
   * 在本地完成过滤与截断。
   */
  async listAssets(type: AssetType, filter: ListAssetsFilter = {}): Promise<AssetDto[]> {
    const payload = await this.getSyncPayload();
    const all: AssetDto[] =
      type === 'memory' ? payload.memories : type === 'rule' ? payload.rules : payload.skills;

    let items = all;
    if (filter.scope) {
      items = items.filter((a) => a.scope === filter.scope);
    }
    if (filter.category && type === 'memory') {
      items = items.filter((a) => a.category === filter.category);
    }
    if (typeof filter.limit === 'number' && filter.limit > 0) {
      items = items.slice(0, filter.limit);
    }
    return items;
  }

  /** 资产详情（skill 类型含附属文件 files） */
  async getAsset(id: string): Promise<AssetDto> {
    return this.request<AssetDto>('GET', `/api/assets/${encodeURIComponent(id)}`);
  }

  /** 创建任意类型资产（创建即写「初始版本」快照） */
  async createAsset(input: CreateAssetInput): Promise<AssetDto> {
    return this.request<AssetDto>('POST', '/api/assets', input);
  }

  /**
   * 更新资产（内容变更会落新版本快照）。
   *
   * 服务端 PATCH /assets/:id 为 AnyAuthGuard 双通道（PAT 可用），CLI 可直接调用；
   * 若 token 无效或命中仍限 Web 会话的端点，错误层会统一转译为友好提示。
   */
  async updateAsset(id: string, input: UpdateAssetInput): Promise<AssetDto> {
    return this.request<AssetDto>('PATCH', `/api/assets/${encodeURIComponent(id)}`, input);
  }

  /** 删除资产（服务端 DELETE 为 AnyAuthGuard 双通道，PAT 可调用） */
  async deleteAsset(id: string): Promise<void> {
    await this.request<void>('DELETE', `/api/assets/${encodeURIComponent(id)}`);
  }

  /** 批量整体替换附属文件（整体替换语义：以本次提交为准，多余文件删除） */
  async replaceFiles(id: string, files: ReplaceFilesInput['files']): Promise<AssetDto> {
    return this.request<AssetDto>(
      'PUT',
      `/api/assets/${encodeURIComponent(id)}/files`,
      { files },
    );
  }

  /** 更新来源追踪元数据（不触发内容快照） */
  async updateSource(id: string, input: UpdateSourceInput): Promise<AssetDto> {
    return this.request<AssetDto>(
      'PATCH',
      `/api/assets/${encodeURIComponent(id)}/source`,
      input,
    );
  }

  /** 版本历史分页（version 倒序，轻量字段） */
  async listRevisions(id: string, page = 1, pageSize = 20): Promise<Paginated<AssetRevisionDto>> {
    const query = `?page=${page}&pageSize=${pageSize}`;
    return this.request<Paginated<AssetRevisionDto>>(
      'GET',
      `/api/assets/${encodeURIComponent(id)}/revisions${query}`,
    );
  }

  /** 版本详情（含完整内容与文件快照） */
  async getRevision(id: string, version: number): Promise<AssetRevisionDetailDto> {
    return this.request<AssetRevisionDetailDto>(
      'GET',
      `/api/assets/${encodeURIComponent(id)}/revisions/${version}`,
    );
  }

  /** 回滚到指定版本（回滚前自动快照，回滚本身始终可撤销） */
  async rollback(id: string, version: number, changeNote?: string): Promise<AssetDto> {
    return this.request<AssetDto>(
      'POST',
      `/api/assets/${encodeURIComponent(id)}/revisions/${version}/rollback`,
      changeNote ? { changeNote } : {},
    );
  }

  /**
   * 记忆语义检索（向量化不可用时服务端自动降级关键词）。
   * 客户端不重复校验长度上限——服务端 Zod 校验返回 400，命令层已提前拦截。
   */
  async searchMemories(q: string, opts: SearchMemoriesOptions = {}): Promise<MemorySearchResult> {
    const params = new URLSearchParams({ q });
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.category) params.set('category', opts.category);
    if (opts.scope) params.set('scope', opts.scope);
    return this.request<MemorySearchResult>(
      'GET',
      `/api/assets/memories/search?${params.toString()}`,
    );
  }

  /** 个人知识库检索（文章 / 每日记录 / 便笺 / 记忆，RAG） */
  async searchKnowledge(q: string, opts: SearchKnowledgeOptions = {}): Promise<KnowledgeSearchDto> {
    const params = new URLSearchParams({ q });
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.sources?.length) params.set('sources', opts.sources.join(','));
    return this.request<KnowledgeSearchDto>('GET', `/api/knowledge/search?${params.toString()}`);
  }

  /** 记忆捕获闭环（密钥检测 → LLM 提炼 → 语义去重 → pending 入库） */
  async createMemory(input: MemorySaveInput): Promise<MemoryCreateResponse> {
    return super.createMemory(input);
  }
}
