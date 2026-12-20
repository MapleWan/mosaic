import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { EmbeddingClientService, EmbeddingOutcome } from '../llm/embedding-client.service.js';
import { KnowledgeIndexService } from './knowledge-index.service.js';
import { chunkSource } from './knowledge-chunker.js';

type FakeRow = {
  chunkIndex: number;
  contentHash: string;
  embeddingModel: string | null;
  embeddedAt: Date | null;
};

/** 假 $executeRaw 直接被 tagged template 调用：首参是 strings，其余是占位值 */
type RawCall = { text: string; values: unknown[] };

function parseRaw(args: unknown[]): RawCall {
  const strings = args[0] as readonly string[];
  return { text: Array.isArray(strings) ? strings.join('') : String(args[0]), values: args.slice(1) };
}

type HarnessOptions = {
  post?: { title: string; summary: string; contentMd: string; space: { ownerId: string } } | null;
  existing?: FakeRow[];
  embedOutcome?: EmbeddingOutcome;
  currentModel?: string | null;
};

function makeHarness(options: HarnessOptions = {}) {
  const rows: FakeRow[] = options.existing ? [...options.existing] : [];
  const post = options.post === undefined ? { title: '测试文章', summary: '', contentMd: '第一段内容。', space: { ownerId: 'u1' } } : options.post;
  const executeRaw = vi.fn(async (...args: unknown[]) => {
    const { text, values } = parseRaw(args);
    // upsert 成功后把行记进内存表，deleteExtraChunks 的回读才贴近真实
    if (text.includes('INSERT INTO')) {
      const chunkIndex = values[5] as number;
      const contentHash = values[8] as string;
      const modelId = values[10] as string | null;
      const embeddedAt = values[11] as Date | null;
      const existing = rows.find((row) => row.chunkIndex === chunkIndex);
      if (existing) {
        existing.contentHash = contentHash;
        existing.embeddingModel = modelId;
        existing.embeddedAt = embeddedAt;
      } else {
        rows.push({ chunkIndex, contentHash, embeddingModel: modelId, embeddedAt });
      }
    }
    return 1;
  });
  const findMany = vi.fn(async () => rows.map((row) => ({ ...row })));
  const deleteMany = vi.fn(async (args: { where: { chunkIndex: { in: number[] } } }) => {
    const drop = new Set(args.where.chunkIndex.in);
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (drop.has(rows[i]!.chunkIndex)) rows.splice(i, 1);
    }
  });
  const prisma = {
    post: { findUnique: vi.fn(async () => post) },
    dailyEntry: { findUnique: vi.fn(async () => null) },
    stickyNote: { findUnique: vi.fn(async () => null) },
    knowledgeChunk: { findMany, deleteMany },
    $executeRaw: executeRaw,
    $executeRawUnsafe: vi.fn(async () => 0),
  } as unknown as PrismaService;

  const embedOutcome = options.embedOutcome ?? {
    status: 'ready',
    modelId: 'text-embedding-v3',
    vectors: [[0.1, 0.2, 0.3]],
  };
  const embedTexts = vi.fn(async () => embedOutcome);
  const embeddings = {
    embedTexts,
    currentModelId: vi.fn(async () => options.currentModel ?? 'text-embedding-v3'),
  } as unknown as EmbeddingClientService;

  return {
    service: new KnowledgeIndexService(prisma, embeddings),
    rows,
    executeRaw,
    findMany,
    deleteMany,
    embedTexts,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('KnowledgeIndexService.syncSource', () => {
  it('源已删除时清掉它的块，不做向量化', async () => {
    const { service, executeRaw, embedTexts } = makeHarness({ post: null });
    await service.syncSource('post', 'p1');
    expect(parseRaw(executeRaw.mock.calls[0]!).text).toContain('DELETE FROM "knowledge_chunks"');
    expect(embedTexts).not.toHaveBeenCalled();
  });

  it('内容未变且向量属于当前模型：跳过 upsert 与向量化', async () => {
    const [chunk] = chunkSource('测试文章', '第一段内容。');
    const { service, executeRaw, embedTexts } = makeHarness({
      existing: [
        {
          chunkIndex: chunk!.index,
          contentHash: chunk!.hash,
          embeddingModel: 'text-embedding-v3',
          embeddedAt: new Date(),
        },
      ],
    });
    await service.syncSource('post', 'p1');
    expect(executeRaw).not.toHaveBeenCalled();
    expect(embedTexts).not.toHaveBeenCalled();
  });

  it('内容变化后重新向量化，upsert 带上模型名', async () => {
    const { service, rows, embedTexts, executeRaw } = makeHarness({
      existing: [{ chunkIndex: 0, contentHash: 'stale-hash', embeddingModel: 'text-embedding-v3', embeddedAt: new Date() }],
    });
    await service.syncSource('post', 'p1');
    const [chunk] = chunkSource('测试文章', '第一段内容。');
    expect(embedTexts).toHaveBeenCalledWith('u1', [chunk!.content]);
    // 最终行的 hash 已更新为新内容的 hash
    expect(rows[0]!.contentHash).toBe(chunk!.hash);
    expect(rows[0]!.embeddingModel).toBe('text-embedding-v3');
    expect(rows[0]!.embeddedAt).not.toBeNull();
    // 向量写成单引号字符串字面量：双引号在 PG 里是列标识符（42703 事故回归）
    expect(JSON.stringify(executeRaw.mock.calls)).toContain("'[0.1,0.2,0.3]'::vector");
  });

  it('向量化不可用时仍保证文本行存在（关键词降级有料可搜）', async () => {
    const { service, rows, executeRaw } = makeHarness({
      embedOutcome: { status: 'unavailable', reason: '未配置' },
    });
    await service.syncSource('post', 'p1');
    const inserts = executeRaw.mock.calls.filter(([query]) => parseRaw([query]).text.includes('INSERT INTO'));
    expect(inserts).toHaveLength(1);
    expect(rows).toHaveLength(1);
    // 文本行的 embedding 为 NULL（模型名与 embedded_at 都是 null）
    const values = parseRaw(inserts[0]!).values;
    expect(values[10]).toBeNull();
    expect(values[11]).toBeNull();
  });

  it('向量化失败（failed）也不抛出，只记日志', async () => {
    const { service } = makeHarness({
      embedOutcome: { status: 'failed', message: '上游 503' },
    });
    await expect(service.syncSource('post', 'p1')).resolves.toBeUndefined();
  });

  it('新内容变短后删掉多余的旧块', async () => {
    const [chunk] = chunkSource('测试文章', '第一段内容。');
    const { service, rows, deleteMany } = makeHarness({
      existing: [
        { chunkIndex: chunk!.index, contentHash: chunk!.hash, embeddingModel: 'm', embeddedAt: new Date() },
        { chunkIndex: 1, contentHash: 'old', embeddingModel: 'm', embeddedAt: new Date() },
        { chunkIndex: 2, contentHash: 'old', embeddingModel: 'm', embeddedAt: new Date() },
      ],
    });
    await service.syncSource('post', 'p1');
    expect(deleteMany).toHaveBeenCalled();
    expect(rows.map((row) => row.chunkIndex)).toEqual([0]);
  });

  it('旧块属于别的模型时强制重建向量', async () => {
    const [chunk] = chunkSource('测试文章', '第一段内容。');
    const { service, embedTexts } = makeHarness({
      existing: [
        { chunkIndex: chunk!.index, contentHash: chunk!.hash, embeddingModel: 'other-model', embeddedAt: new Date() },
      ],
    });
    await service.syncSource('post', 'p1');
    expect(embedTexts).toHaveBeenCalled();
  });
});

describe('KnowledgeIndexService.schedule / removeSource', () => {
  it('schedule 只起防抖定时器，窗口末尾才入队', async () => {
    const { service, findMany } = makeHarness();
    service.schedule('post', 'p1');
    vi.advanceTimersByTime(59_000);
    expect(findMany).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    await vi.runAllTimersAsync();
    // 入队后串行 worker 跑过 syncSource（读既有块）
    expect(findMany).toHaveBeenCalled();
  });

  it('removeSource 清掉未触发的防抖并同步删块', async () => {
    const { service, findMany, executeRaw } = makeHarness({
      existing: [{ chunkIndex: 0, contentHash: 'x', embeddingModel: 'm', embeddedAt: new Date() }],
    });
    service.schedule('post', 'p1');
    await service.removeSource('post', 'p1');
    expect(parseRaw(executeRaw.mock.calls[0]!).text).toContain('DELETE FROM "knowledge_chunks"');
    vi.advanceTimersByTime(70_000);
    await vi.runAllTimersAsync();
    // 防抖已清：不应再触发 syncSource
    expect(findMany).not.toHaveBeenCalled();
  });
});
