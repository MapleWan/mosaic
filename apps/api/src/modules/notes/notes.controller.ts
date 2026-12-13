import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import {
  CreateNoteInputSchema,
  UpdateNoteInputSchema,
  type CreateNoteInput,
  type StickyNoteDto,
  type UpdateNoteInput,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { NotesService } from './notes.service.js';

/**
 * 便笺入口：整体需要登录，数据全部按当前用户隔离。
 * 写操作的 CSRF 校验由全局 CsrfGuard 覆盖，这里无需额外处理。
 */
@Controller('notes')
@UseGuards(SessionGuard)
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  /** 全部便笺：置顶优先、最近更新在前；量小不分页 */
  @Get()
  list(@CurrentViewer() viewer: Viewer): Promise<StickyNoteDto[]> {
    return this.notes.list(viewer);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(CreateNoteInputSchema)) input: CreateNoteInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<StickyNoteDto> {
    return this.notes.create(input, viewer);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateNoteInputSchema)) input: UpdateNoteInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<StickyNoteDto> {
    return this.notes.update(id, input, viewer);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.notes.remove(id, viewer);
  }
}
