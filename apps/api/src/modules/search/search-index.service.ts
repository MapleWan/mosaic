import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';

/**
 * 正文参与索引的最大字符数：PostgreSQL 单个 tsvector 上限 1MB，
 * 超长正文会触发 54000 program_limit_exceeded，这里先截断再写入，原文仍完整入库。
 */
export const VECTOR_CONTENT_LIMIT = 200_000;

interface RefreshDoc {
  title: string;
  summary: string;
  /** 标签名以空格拼接后并入 B 权重 */
  tagText: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** PostgreSQL 54000 program_limit_exceeded：字符串超出 tsvector 上限 */
function isTsVectorTooLong(error: unknown): boolean {
  if (!isRecord(error)) {
    return false;
  }

  // Prisma 会把原始 SQL 错误包成 P2010，真实错误码在 meta.code / meta.message 里
  const candidates: unknown[] = [error.code, error.message];
  if (isRecord(error.meta)) {
    candidates.push(error.meta.code, error.meta.message);
  }
  const text = candidates.filter((item): item is string => typeof item === 'string').join(' ');

  if (/\b54000\b/.test(text)) {
    return true;
  }
  return /tsvector/i.test(text) && /(too long|too large|exceed)/i.test(text);
}

/**
 * search_vector 的唯一维护入口（P4 的搜索查询不在本服务内）。
 *
 * - 权重：标题 A / 摘要 B / 标签 B / 正文 C
 * - 一条 $executeRaw 完成更新；标签名先在 TS 侧聚合，避免相关子查询
 * - 失败只记日志绝不抛出，搜索索引问题不能阻断业务写入
 */
@Injectable()
export class SearchIndexService {
  private readonly logger = new Logger(SearchIndexService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 刷新单篇文章的检索向量；文章已被删除时静默返回 */
  async refresh(postId: string): Promise<void> {
    let doc: RefreshDoc;
    let contentMd: string;

    try {
      const post = await this.prisma.post.findUnique({
        where: { id: postId },
        select: {
          title: true,
          summary: true,
          contentMd: true,
          postTags: { select: { tag: { select: { name: true } } } },
        },
      });
      if (!post) {
        return;
      }

      doc = {
        title: post.title,
        summary: post.summary,
        tagText: post.postTags.map((item) => item.tag.name).join(' '),
      };
      contentMd = post.contentMd;
    } catch (error) {
      this.logger.error(
        `读取文章失败，跳过搜索索引刷新：post=${postId}`,
        error instanceof Error ? error.stack : String(error),
      );
      return;
    }

    try {
      await this.writeDoc(postId, doc, contentMd);
    } catch (error) {
      if (!isTsVectorTooLong(error)) {
        this.logger.error(
          `刷新搜索索引失败：post=${postId}`,
          error instanceof Error ? error.stack : String(error),
        );
        return;
      }

      // 降级：只索引标题 / 摘要 / 标签，保证发布流程不被超长正文阻断
      this.logger.warn(
        `正文超出 tsvector 上限，降级为仅索引标题/摘要/标签：post=${postId}`,
      );
      try {
        await this.writeDoc(postId, doc, '');
      } catch (fallbackError) {
        this.logger.error(
          `降级刷新搜索索引仍失败：post=${postId}`,
          fallbackError instanceof Error ? fallbackError.stack : String(fallbackError),
        );
      }
    }
  }

  /** 批量刷新（导入、批量维护）；去重后串行执行，避免一次占满连接池 */
  async refreshMany(postIds: string[]): Promise<void> {
    for (const postId of new Set(postIds)) {
      await this.refresh(postId);
    }
  }

  private async writeDoc(postId: string, doc: RefreshDoc, contentMd: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "posts"
      SET "search_vector" =
        setweight(to_tsvector('public.chinese', ${doc.title}), 'A') ||
        setweight(to_tsvector('public.chinese', ${doc.summary}), 'B') ||
        setweight(to_tsvector('public.chinese', ${doc.tagText}), 'B') ||
        setweight(to_tsvector('public.chinese', left(${contentMd}, ${VECTOR_CONTENT_LIMIT}::int)), 'C')
      WHERE "id" = ${postId}
    `;
  }
}
