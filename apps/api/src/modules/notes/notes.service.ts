import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ErrorCode,
  MAX_NOTES_PER_USER,
  MAX_NOTE_ACTIVITY_ITEMS,
  type CreateNoteInput,
  type NoteActivityDto,
  type StickyNoteDto,
  type UpdateNoteInput,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { dayRangeInZone, isInDayRange, todayInAppZone } from '../../common/date/day-range.js';
import { selectProvidedFields } from '../../common/patch/provided-fields.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import { NOTE_SELECT, toNoteDto } from './notes.mapper.js';

/**
 * 便笺读写。
 *
 * 与 journal 同一套口径：所有读写都以 `userId = viewer.user.id` 收窄，
 * 按 id 访问一律 `findFirst({ id, userId })`，查不到就 404（不泄露存在性）。
 * 便量小（上限 MAX_NOTES_PER_USER），列表不分页，排序固定「置顶优先、最近更新在前」。
 */
@Injectable()
export class NotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgeIndex: KnowledgeIndexService,
  ) {}

  async list(viewer: Viewer): Promise<StickyNoteDto[]> {
    const userId = this.userId(viewer);
    const rows = await this.prisma.stickyNote.findMany({
      where: { userId },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
      select: NOTE_SELECT,
    });
    return rows.map(toNoteDto);
  }

  /**
   * 某一天新增或编辑过的便笺（智能体生成每日日志的素材，口径同 posts.listActivity）。
   *
   * 便笺不挂在任何一天，「当天的便笺」只能靠时间戳圈定：updatedAt 落在当天区间内
   * 即算当天动过，再用 createdToday 区分新建与编辑。只给压平空白后的短摘录，
   * 不把全文塞进模型上下文；需要原文的条目拿 id 走 readForAgent 深读。
   */
  async listActivity(
    viewer: Viewer,
    query: { day?: string; limit?: number } = {},
  ): Promise<NoteActivityDto> {
    const userId = this.userId(viewer);

    const day = query.day ?? todayInAppZone();
    const range = dayRangeInZone(day);
    if (!range) {
      throw this.badRequest('日期不合法，应为真实存在的 YYYY-MM-DD');
    }

    const limit = Math.min(
      Math.max(query.limit ?? MAX_NOTE_ACTIVITY_ITEMS, 1),
      MAX_NOTE_ACTIVITY_ITEMS,
    );

    const rows = await this.prisma.stickyNote.findMany({
      where: {
        userId,
        updatedAt: { gte: range.start, lt: range.end },
      },
      select: NOTE_SELECT,
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });

    return {
      day,
      items: rows.map((row) => ({
        id: row.id,
        excerpt: buildNoteExcerpt(row.content),
        pinned: row.pinned,
        createdToday: isInDayRange(row.createdAt, range),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  }

  /**
   * 智能体深读单张便笺（notes.read 的服务层）。
   *
   * 不另开窗口游标：单张正文上限 MAX_NOTE_CONTENT_LENGTH（2000 字），一次给完
   * 也不会挤爆 24000 字的上下文；归属同其他方法——按 id + userId 查，查不到 404。
   */
  async readForAgent(viewer: Viewer, id: string): Promise<StickyNoteDto> {
    const userId = this.userId(viewer);
    const note = await this.prisma.stickyNote.findFirst({
      where: { id, userId },
      select: NOTE_SELECT,
    });
    if (!note) {
      throw this.notFound('便笺不存在');
    }
    return toNoteDto(note);
  }

  /** 新建便笺：正文去空格后不得为空；color 缺省 plain；超过总量上限返回 400 */
  async create(input: CreateNoteInput, viewer: Viewer): Promise<StickyNoteDto> {
    const userId = this.userId(viewer);
    const content = input.content.trim();
    if (!content) {
      throw this.badRequest('便笺内容不能为空');
    }
    const total = await this.prisma.stickyNote.count({ where: { userId } });
    if (total >= MAX_NOTES_PER_USER) {
      throw this.badRequest(`便笺最多 ${MAX_NOTES_PER_USER} 张，请先清理旧的`);
    }

    const note = await this.prisma.stickyNote.create({
      data: {
        userId,
        content,
        color: input.color ?? 'plain',
        pinned: input.pinned ?? false,
      },
      select: NOTE_SELECT,
    });
    this.knowledgeIndex.schedule('note', note.id);
    return toNoteDto(note);
  }

  /** 更新便笺：PATCH 语义，只写显式提供的字段；正文改动同样拒绝纯空白 */
  async update(id: string, input: UpdateNoteInput, viewer: Viewer): Promise<StickyNoteDto> {
    const userId = this.userId(viewer);
    await this.requireOwn(id, userId);

    const patch = selectProvidedFields(input);
    const data: Prisma.StickyNoteUncheckedUpdateInput = {};
    if (patch.content !== undefined) {
      const content = patch.content.trim();
      if (!content) {
        throw this.badRequest('便笺内容不能为空');
      }
      data.content = content;
    }
    if (patch.color !== undefined) data.color = patch.color;
    if (patch.pinned !== undefined) data.pinned = patch.pinned;

    const note = await this.prisma.stickyNote.update({ where: { id }, data, select: NOTE_SELECT });
    this.knowledgeIndex.schedule('note', note.id);
    return toNoteDto(note);
  }

  async remove(id: string, viewer: Viewer): Promise<void> {
    const userId = this.userId(viewer);
    await this.requireOwn(id, userId);
    await this.prisma.stickyNote.delete({ where: { id } });
    // 知识块没有 FK 级联，删除后立即清块
    await this.knowledgeIndex.removeSource('note', id);
  }

  /* ------------------------------ 内部工具 ------------------------------ */

  private userId(viewer: Viewer): string {
    // 路由整体挂了 SessionGuard，到这里必然已登录
    return viewer.user!.id;
  }

  private async requireOwn(id: string, userId: string): Promise<void> {
    const note = await this.prisma.stickyNote.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!note) {
      throw this.notFound('便笺不存在');
    }
  }

  private badRequest(message: string): BadRequestException {
    return new BadRequestException({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message,
    });
  }

  private notFound(message: string): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message,
    });
  }
}

/** 摘录：多行速记压成一行，超过 160 字截断（与 posts 的 buildExcerpt 同口径） */
function buildNoteExcerpt(content: string): string {
  const plain = content.replace(/\s+/g, ' ').trim();
  return plain.length > 160 ? `${plain.slice(0, 160)}…` : plain;
}
