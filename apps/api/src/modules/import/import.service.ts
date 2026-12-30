import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  type ImportCommitInput,
  type ImportPreviewItem,
  type ImportPreviewResult,
  type ImportResult,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import {
  findAvailableSlug,
  normalizeSlug,
  randomSlug,
  slugifyName,
  slugifyTitle,
} from '../../common/slug/slug.util.js';
import type { UploadedFileLike } from '../../common/http/uploaded-file.js';
import { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { SearchIndexService } from '../search/search-index.service.js';
import { parseImportDate, parseMarkdownFile } from './frontmatter.util.js';
import {
  duplicateReason,
  findDuplicatePost,
  isDuplicatePost,
  type PostIdentity,
} from './import-duplicate.util.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  IMPORT_MAX_FILES,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_TOTAL_BYTES,
  assertImportFileBatch,
} from './import-limits.util.js';

export { IMPORT_MAX_FILES, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_TOTAL_BYTES };

/**
 * Markdown 批量导入：
 * - preview：解析 frontmatter + 判重，返回可编辑草稿（不写库）
 * - commit：逐项独立事务写入（单篇失败不拖垮整批），默认 draft + private，
 *   标签 / 系列按名称复用或创建，全部完成后统一 refreshMany 刷新检索向量
 * - 目标空间必须是当前用户自己 owner 的空间
 */
@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly searchIndex: SearchIndexService,
    private readonly knowledgeIndex: KnowledgeIndexService,
  ) {}

  async preview(
    files: UploadedFileLike[],
    spaceId: string,
    viewer: Viewer,
  ): Promise<ImportPreviewResult> {
    await this.requireSpace(spaceId, viewer);
    assertImportFileBatch(files);

    // 一次性拉取空间内已有文章判重：导入量小，内存比较比逐文件 SQL 更省
    const existing = await this.prisma.post.findMany({
      where: { spaceId },
      select: { title: true, publishedAt: true },
    });

    const items: ImportPreviewItem[] = files.map((file, index) => {
      const parsed = parseMarkdownFile(file.originalname, file.buffer.toString('utf8'));
      const identity: PostIdentity = { title: parsed.title, publishedAt: parsed.date };
      const duplicate = findDuplicatePost(existing, identity);
      const reason = duplicate ? duplicateReason(identity) : undefined;

      return {
        tempId: `tmp-${index + 1}`,
        fileName: file.originalname,
        title: parsed.title,
        date: parsed.date,
        summary: parsed.summary,
        tags: parsed.tags,
        series: parsed.series,
        slug: parsed.slug,
        contentMd: parsed.contentMd,
        conflict: duplicate ? 'duplicate' : 'none',
        ...(reason ? { reason } : {}),
      };
    });

    return { spaceId, items };
  }

  async commit(input: ImportCommitInput, viewer: Viewer): Promise<ImportResult> {
    await this.requireSpace(input.spaceId, viewer);

    // 本地保留一份身份列表：同一批次内两个文件互相重复时也能识别
    const existing: PostIdentity[] = await this.prisma.post.findMany({
      where: { spaceId: input.spaceId },
      select: { title: true, publishedAt: true },
    });

    const result: ImportResult = { created: 0, skipped: 0, failed: [] };
    const createdIds: string[] = [];

    for (const item of input.items) {
      const identity: PostIdentity = { title: item.title, publishedAt: item.date ?? null };
      if (findDuplicatePost(existing, identity)) {
        result.skipped += 1;
        continue;
      }

      try {
        const created = await this.prisma.$transaction((tx) =>
          this.createOne(tx, input.spaceId, item, identity),
        );
        if (!created) {
          // 事务内二次判重命中（并发提交或标题大小写差异）
          result.skipped += 1;
          continue;
        }

        result.created += 1;
        createdIds.push(created.id);
        existing.push({ title: item.title, publishedAt: created.publishedAt });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`导入失败：${item.fileName}：${reason}`);
        result.failed.push({ fileName: item.fileName, reason });
      }
    }

    // 导入全部结束后统一刷新检索索引（单篇失败不影响其它篇目）
    await this.indexCreated(createdIds);
    return result;
  }

  async indexCreated(createdIds: string[]): Promise<void> {
    await this.searchIndex.refreshMany(createdIds);
    // 知识块索引走同一批 id：防抖 + hash 比对，导入量大也不会堆死向量化队列
    for (const id of createdIds) this.knowledgeIndex.schedule('post', id);
  }

  /** 单篇导入事务：二次判重 → 标签/系列 → slug → 建文章 */
  private async createOne(
    tx: Prisma.TransactionClient,
    spaceId: string,
    item: ImportPreviewItem,
    identity: PostIdentity,
  ): Promise<{ id: string; publishedAt: Date | null } | null> {
    const conflicts = await tx.post.findMany({
      where: { spaceId, title: { equals: item.title.trim(), mode: 'insensitive' } },
      select: { title: true, publishedAt: true },
    });
    if (conflicts.some((post) => isDuplicatePost(identity, post))) {
      return null;
    }

    return this.insertDraft(tx, spaceId, item);
  }

  /** 新空间归档允许同名同日文章，普通导入仍在 createOne 中判重。 */
  async insertDraft(
    tx: Prisma.TransactionClient,
    spaceId: string,
    item: Pick<ImportPreviewItem, 'title' | 'slug' | 'summary' | 'tags' | 'series' | 'date' | 'contentMd'>,
    archive?: { coverImageId: string | null; seriesOrder: number | null; publishedAt: Date | null },
  ) {
    const tagIds = await this.resolveTagIds(tx, spaceId, item.tags);
    const seriesId = item.series ? await this.resolveSeriesId(tx, spaceId, item.series) : null;

    const base = normalizeSlug(item.slug) ?? slugifyTitle(item.title);
    const slug = await findAvailableSlug(base, async (candidate) => {
      const clash = await tx.post.findUnique({
        where: { spaceId_slug: { spaceId, slug: candidate } },
        select: { id: true },
      });
      return clash !== null;
    });

    const post = await tx.post.create({
      data: {
        spaceId,
        slug,
        title: item.title,
        summary: item.summary ?? '',
        contentMd: item.contentMd,
        // 导入默认草稿 + 私密，用户确认后再发布
        status: 'draft',
        visibility: 'private',
        seriesId,
        publishedAt: item.date ? parseImportDate(item.date) : null,
        ...archive,
      },
      select: { id: true, publishedAt: true },
    });

    if (tagIds.length > 0) {
      await tx.postTag.createMany({
        data: tagIds.map((tagId) => ({ postId: post.id, tagId })),
        skipDuplicates: true,
      });
    }

    return post;
  }

  /** 标签按 (spaceId, slug) upsert 复用；纯符号名称转写失败时退化为随机 slug */
  private async resolveTagIds(
    tx: Prisma.TransactionClient,
    spaceId: string,
    names: string[],
  ): Promise<string[]> {
    const ids = new Set<string>();

    for (const rawName of names) {
      const name = rawName.trim();
      if (!name) {
        continue;
      }
      const slug = slugifyName(name) ?? randomSlug('tag');
      const tag = await tx.tag.upsert({
        where: { spaceId_slug: { spaceId, slug } },
        update: {},
        create: { spaceId, name, slug },
        select: { id: true },
      });
      ids.add(tag.id);
    }

    return [...ids];
  }

  /** 系列按 (spaceId, slug) upsert 复用 */
  private async resolveSeriesId(
    tx: Prisma.TransactionClient,
    spaceId: string,
    rawName: string,
  ): Promise<string | null> {
    const name = rawName.trim();
    if (!name) {
      return null;
    }
    const slug = slugifyName(name) ?? randomSlug('series');
    const series = await tx.series.upsert({
      where: { spaceId_slug: { spaceId, slug } },
      update: {},
      create: { spaceId, name, slug },
      select: { id: true },
    });
    return series.id;
  }

  /** 目标空间必须存在且属于当前用户；他人空间与不存在的空间同样报 400 */
  private async requireSpace(spaceId: string, viewer: Viewer): Promise<void> {
    const space = await this.prisma.space.findUnique({
      where: { id: spaceId },
      select: { id: true, ownerId: true },
    });
    if (!space || !viewer.user || space.ownerId !== viewer.user.id) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '目标空间不存在',
      });
    }
  }
}
