import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { S3Service } from '../images/s3.service.js';
import type { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { RevisionService } from './revision.service.js';
import { SkillStorageService } from './skill-storage.service.js';

/** 简易内存状态：验证 currentVersion 与 asset_revisions 的版本号不变量 */
function makeHarness(type: 'skill' | 'rule' = 'skill') {
  const now = new Date('2026-12-24T00:00:00.000Z');
  const asset: Record<string, unknown> & {
    id: string;
    userId: string;
    type: string;
    currentVersion: number;
    content: string;
    mainObjectKey: string;
  } = {
    id: 'asset-1',
    userId: 'user-1',
    type,
    status: 'active',
    scope: 'user',
    category: null,
    title: '测试资产',
    tags: '',
    content: '',
    mainObjectKey: '',
    rawInput: null,
    sourceHarness: null,
    projectAnchorId: null,
    promotedToId: null,
    sourceUrl: null,
    generationMethod: null,
    derivedFromId: null,
    authorName: null,
    authorUrl: null,
    currentVersion: 1,
    createdAt: now,
    updatedAt: now,
  };
  let files: Array<{ id: string; path: string; content: string; isExecutable: boolean; objectKey: string }> = [];
  const revisions: Array<Record<string, unknown> & { id: string; assetId: string; version: number }> = [];
  let revisionSeq = 0;

  const tx = {
    agentAsset: {
      findUnique: vi.fn(async () => ({ ...asset })),
      findFirst: vi.fn(async () => ({ ...asset, files: files.map((f) => ({ ...f })) })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(asset, data);
        return { ...asset };
      }),
      updateMany: vi.fn(
        async ({ where, data }: { where: { currentVersion: number }; data: Record<string, unknown> }) => {
          if (asset.currentVersion !== where.currentVersion) return { count: 0 };
          const cv = data.currentVersion;
          if (typeof cv === 'number') asset.currentVersion = cv;
          else if (cv && typeof cv === 'object' && 'increment' in cv) {
            asset.currentVersion += (cv as { increment: number }).increment;
          }
          return { count: 1 };
        },
      ),
    },
    agentAssetFile: {
      findMany: vi.fn(async () => files.map((f) => ({ ...f }))),
      deleteMany: vi.fn(async () => {
        files = [];
      }),
      createMany: vi.fn(
        async ({
          data,
        }: {
          data: Array<{ path: string; content: string; isExecutable: boolean; objectKey: string }>;
        }) => {
          files = data.map((d, i) => ({ id: `file-${i}-${files.length}`, ...d }));
        },
      ),
    },
    assetRevision: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const version = data.version as number;
        if (revisions.some((r) => r.version === version)) {
          throw new Error(`unique constraint violated: assetId_version (${version})`);
        }
        const row = {
          id: `rev-${++revisionSeq}`,
          assetId: asset.id,
          version,
          ...data,
          createdAt: new Date(now.getTime() + revisionSeq * 1000),
        };
        revisions.push(row);
        return row;
      }),
      findMany: vi.fn(async ({ skip = 0 }: { skip?: number }) => {
        const sorted = [...revisions].sort((a, b) => b.version - a.version);
        return sorted.slice(skip);
      }),
      deleteMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        const ids = new Set(where.id.in);
        for (let i = revisions.length - 1; i >= 0; i -= 1) {
          if (ids.has(revisions[i]!.id)) revisions.splice(i, 1);
        }
      }),
      findUnique: vi.fn(
        async ({ where }: { where: { assetId_version: { version: number } } }) =>
          revisions.find((r) => r.version === where.assetId_version.version) ?? null,
      ),
    },
  };

  const prisma = {
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    agentAsset: tx.agentAsset,
    assetRevision: tx.assetRevision,
  } as unknown as PrismaService;

  const s3Store = new Map<string, Buffer>();
  const s3 = {
    putObject: vi.fn(async (key: string, body: Buffer | string) => {
      s3Store.set(key, Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
    }),
    getObjectBuffer: vi.fn(async (key: string) => {
      const value = s3Store.get(key);
      if (!value) {
        const err = new Error('NoSuchKey') as Error & { name: string };
        err.name = 'NoSuchKey';
        throw err;
      }
      return value;
    }),
    deleteObject: vi.fn(async (key: string) => {
      s3Store.delete(key);
    }),
    deletePrefix: vi.fn(async (prefix: string) => {
      for (const key of [...s3Store.keys()]) if (key.startsWith(prefix)) s3Store.delete(key);
    }),
    getStatus: vi.fn(() => ({ ready: true, bucket: 'test' })),
  };
  const skillStorage = new SkillStorageService(prisma, s3 as unknown as S3Service);
  const service = new RevisionService(
    prisma,
    { schedule: vi.fn() } as unknown as KnowledgeIndexService,
    skillStorage,
  );

  return { service, skillStorage, tx, asset, revisions };
}

describe('RevisionService 版本号语义（currentVersion = 当前内容版本号）', () => {
  it('初始快照不推进 currentVersion：新建资产就是 v1，且 v1 快照从 S3 还原初版正文', async () => {
    const h = makeHarness('skill');
    const head = await h.skillStorage.writeHeadTree('asset-1', '# 初版正文', [
      { path: 'scripts/run.sh', content: 'echo v1', isExecutable: true },
    ]);
    h.asset.mainObjectKey = head.mainObjectKey;
    h.asset.content = '# 初版正文';
    await h.tx.agentAssetFile.createMany({
      data: head.files.map((f) => ({ ...f, content: '' })),
    });

    const version = await h.service.createSnapshot('asset-1', 'web', '初始版本', {
      advanceVersion: false,
    });
    expect(version).toBe(1);
    expect(h.asset.currentVersion).toBe(1);
    expect(h.revisions).toHaveLength(1);
    expect(h.revisions[0]?.version).toBe(1);

    const rev1 = await h.service.getRevision('user-1', 'asset-1', 1);
    expect(rev1.content).toBe('# 初版正文');
    expect(rev1.filesSnapshot).toEqual([
      { path: 'scripts/run.sh', content: 'echo v1', isExecutable: true },
    ]);
  });

  it('update 在同一事务内先写新内容再推进版本：v2 快照保存的是新内容，v1 保持不变', async () => {
    const h = makeHarness('rule');
    // 初始内容落 v1
    h.asset.content = '第一版内容';
    await h.service.createSnapshot('asset-1', 'web', '初始版本', { advanceVersion: false });

    // 模拟 AssetsService.update 的 applyInTx
    const v2 = await h.service.createSnapshot('asset-1', 'web', '更新内容', {
      applyInTx: async (tx) => {
        await tx.agentAsset.update({ where: { id: 'asset-1' }, data: { content: '第二版内容' } });
      },
    });
    expect(v2).toBe(2);
    expect(h.asset.currentVersion).toBe(2);

    expect((await h.service.getRevision('user-1', 'asset-1', 1)).content).toBe('第一版内容');
    expect((await h.service.getRevision('user-1', 'asset-1', 2)).content).toBe('第二版内容');
  });

  it('rollback 生成新版本（不覆盖目标历史快照），再回滚原版本即可撤销', async () => {
    const h = makeHarness('rule');
    h.asset.content = 'v1 正文';
    await h.service.createSnapshot('asset-1', 'web', '初始版本', { advanceVersion: false });
    await h.service.createSnapshot('asset-1', 'web', '第二次修改', {
      applyInTx: async (tx) => {
        await tx.agentAsset.update({ where: { id: 'asset-1' }, data: { content: 'v2 正文' } });
      },
    });

    const rolled = await h.service.rollback('user-1', 'asset-1', 1, 'web');
    expect(rolled.currentVersion).toBe(3);
    expect(rolled.content).toBe('v1 正文');
    expect(h.revisions.map((r) => r.version)).toEqual([1, 2, 3]);

    // v3 快照记录的就是回滚后的当前状态；v1、v2 历史原封不动
    expect((await h.service.getRevision('user-1', 'asset-1', 3)).content).toBe('v1 正文');
    expect((await h.service.getRevision('user-1', 'asset-1', 2)).content).toBe('v2 正文');

    // 撤销回滚：回到 v2
    const undo = await h.service.rollback('user-1', 'asset-1', 2, 'web');
    expect(undo.currentVersion).toBe(4);
    expect(undo.content).toBe('v2 正文');
  });
});
