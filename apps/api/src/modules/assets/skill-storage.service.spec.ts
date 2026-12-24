import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../common/prisma/prisma.service.js';
import type { S3Service } from '../images/s3.service.js';
import {
  SkillStorageService,
  mapWithConcurrency,
  parseStoredSnapshot,
} from './skill-storage.service.js';

/** 内存 S3 fake：模拟 put/get/delete，支持模拟指定 key 写入失败 */
function makeS3Fake(failPutForSuffix?: string) {
  const store = new Map<string, Buffer>();
  const s3 = {
    store,
    putObject: vi.fn(async (key: string, body: Buffer) => {
      if (failPutForSuffix && key.endsWith(failPutForSuffix)) {
        throw new Error('simulated s3 put failure');
      }
      store.set(key, Buffer.from(body));
    }),
    getObjectBuffer: vi.fn(async (key: string) => {
      const value = store.get(key);
      if (!value) {
        const err = new Error('NoSuchKey') as Error & { name: string };
        err.name = 'NoSuchKey';
        throw err;
      }
      return value;
    }),
    deleteObject: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    deletePrefix: vi.fn(async (prefix: string) => {
      for (const key of [...store.keys()]) {
        if (key.startsWith(prefix)) store.delete(key);
      }
    }),
    getStatus: vi.fn(() => ({ ready: true, bucket: 'test' })),
  };
  return s3;
}

describe('mapWithConcurrency', () => {
  it('保持顺序且不超出并发上限', async () => {
    let active = 0;
    let peak = 0;
    const result = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 3, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return n * 2;
    });
    expect(result).toEqual([2, 4, 6, 8, 10, 12]);
    expect(peak).toBeLessThanOrEqual(3);
  });
});

describe('parseStoredSnapshot', () => {
  it('同时兼容旧格式（含 content）与新格式（含 objectKey）', () => {
    const oldStyle = [{ path: 'scripts/a.sh', content: 'echo a', isExecutable: true }];
    const newStyle = [{ path: 'scripts/a.sh', objectKey: 'skills/s1/r/a.sh', isExecutable: true }];
    expect(parseStoredSnapshot(oldStyle)).toEqual(oldStyle);
    expect(parseStoredSnapshot(newStyle)).toEqual(newStyle);
    expect(parseStoredSnapshot([{ path: 123 }])).toEqual([]);
    expect(parseStoredSnapshot(null)).toEqual([]);
  });
});

describe('SkillStorageService', () => {
  it('写入 head 目录后正文存 S3，hydrateAssetDto 从 S3 读回完整文件树', async () => {
    const s3 = makeS3Fake();
    const service = new SkillStorageService({} as PrismaService, s3 as unknown as S3Service);

    const head = await service.writeHeadTree('skill-1', '# v1 主文件', [
      { path: 'scripts/run.sh', content: 'echo run', isExecutable: true },
    ]);
    expect(head.mainObjectKey).toMatch(/^skills\/skill-1\/head-/);
    expect(s3.store.size).toBe(2);

    const dto = await service.hydrateAssetDto({
      id: 'skill-1',
      type: 'skill',
      status: 'active',
      scope: 'user',
      category: null,
      title: '测试技能',
      tags: '',
      content: '# v1 主文件（DB 摘要缓存）',
      mainObjectKey: head.mainObjectKey,
      rawInput: null,
      sourceHarness: null,
      projectAnchorId: null,
      promotedToId: null,
      sourceUrl: null,
      generationMethod: null,
      derivedFromId: null,
      authorName: null,
      authorUrl: null,
      currentVersion: 2,
      createdAt: new Date('2026-12-24T00:00:00.000Z'),
      updatedAt: new Date('2026-12-24T00:00:00.000Z'),
      files: [
        {
          path: 'scripts/run.sh',
          content: '', // DB 不留副本
          isExecutable: true,
          objectKey: head.files[0]?.objectKey ?? '',
        },
      ],
    });

    // S3 里的 SKILL.md 才是真身（即使 DB 缓存故意写错也不影响详情）
    expect(dto.content).toBe('# v1 主文件');
    expect(dto.files).toEqual([
      { path: 'scripts/run.sh', content: 'echo run', isExecutable: true },
    ]);
  });

  it('未迁移的存量行（objectKey 为空）回退读 DB content；写入部分失败时清理已上传对象', async () => {
    const s3Fail = makeS3Fake('bad.sh');
    const serviceFail = new SkillStorageService({} as PrismaService, s3Fail as unknown as S3Service);
    await expect(
      serviceFail.writeHeadTree('skill-2', '# main', [
        { path: 'ok.sh', content: 'ok', isExecutable: false },
        { path: 'bad.sh', content: 'bad', isExecutable: false },
      ]),
    ).rejects.toMatchObject({ status: 503 });
    expect(s3Fail.store.size).toBe(0); // 已上传的 ok.sh 和 SKILL.md 必须补偿清理掉

    const s3 = makeS3Fake();
    const service = new SkillStorageService({} as PrismaService, s3 as unknown as S3Service);
    const files = await service.readFilesText([
      { path: 'legacy.sh', content: 'legacy body', isExecutable: false, objectKey: '' },
    ]);
    expect(files[0]?.content).toBe('legacy body');
    expect(s3.getObjectBuffer).not.toHaveBeenCalled();
  });

  it('不同批次与快照副本 key 完全独立，删除旧快照不影响新 head', async () => {
    const s3 = makeS3Fake();
    const service = new SkillStorageService({} as PrismaService, s3 as unknown as S3Service);

    const head = await service.writeHeadTree('s1', 'v1', [{ path: 'a.txt', content: 'A1', isExecutable: false }]);
    const rev1 = await service.writeRevisionCopy('s1', 1, 'v1', [{ path: 'a.txt', content: 'A1', isExecutable: false }]);
    const head2 = await service.writeHeadMain('s1', 'v2');
    expect(head.mainObjectKey).not.toBe(head2.mainObjectKey);
    expect(rev1.mainObjectKey).not.toBe(head.mainObjectKey);

    // prune 删除 rev1 副本 + 清理旧 head，head2 与内容不受影响
    await service.deleteSnapshotObjects([
      { mainObjectKey: rev1.mainObjectKey, filesSnapshot: rev1.files },
    ]);
    await service.deleteKeysBestEffort([head.mainObjectKey]);

    expect(s3.store.has(head2.mainObjectKey)).toBe(true);
    expect((await s3.getObjectBuffer(head2.mainObjectKey)).toString('utf8')).toBe('v2');
    expect(s3.store.has(rev1.mainObjectKey)).toBe(false);
  });
});
