import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ErrorCode,
  MAX_NOTES_PER_USER,
  type CreateNoteInput,
  type StickyNoteDto,
  type UpdateNoteInput,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { selectProvidedFields } from '../../common/patch/provided-fields.js';
import type { Prisma } from '../../generated/prisma/client.js';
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
  constructor(private readonly prisma: PrismaService) {}

  async list(viewer: Viewer): Promise<StickyNoteDto[]> {
    const userId = this.userId(viewer);
    const rows = await this.prisma.stickyNote.findMany({
      where: { userId },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
      select: NOTE_SELECT,
    });
    return rows.map(toNoteDto);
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
    return toNoteDto(note);
  }

  async remove(id: string, viewer: Viewer): Promise<void> {
    const userId = this.userId(viewer);
    await this.requireOwn(id, userId);
    await this.prisma.stickyNote.delete({ where: { id } });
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
