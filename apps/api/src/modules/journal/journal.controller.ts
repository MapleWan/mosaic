import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApplyTemplateInputSchema,
  ApplyTodoTemplateInputSchema,
  CheckinInputSchema,
  CreateTemplateInputSchema,
  CreateTodoInputSchema,
  CreateTodoTemplateInputSchema,
  JournalTimelineQuerySchema,
  SaveDayInputSchema,
  UpdateTemplateInputSchema,
  UpdateTodoInputSchema,
  UpdateTodoTemplateInputSchema,
  type ApplyTemplateInput,
  type ApplyTodoTemplateInput,
  type ApplyTodoTemplateResultDto,
  type CheckinInput,
  type CheckinResultDto,
  type CreateTemplateInput,
  type CreateTodoInput,
  type CreateTodoTemplateInput,
  type DailyEntryDto,
  type DailyTemplateDto,
  type DailyTodoTemplateDto,
  type JournalDayDto,
  type JournalTimelineDto,
  type JournalTimelineQuery,
  type JournalTodayDto,
  type SaveDayInput,
  type TodoItemDto,
  type UpdateTemplateInput,
  type UpdateTodoInput,
  type UpdateTodoTemplateInput,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { JournalService } from './journal.service.js';

/**
 * 每日记录入口：整体需要登录，数据全部按当前用户隔离。
 * 写操作的 CSRF 校验由全局 CsrfGuard 覆盖，这里无需额外处理。
 */
@Controller('journal')
@UseGuards(SessionGuard)
export class JournalController {
  constructor(private readonly journal: JournalService) {}

  @Post('auto-open')
  @HttpCode(200)
  autoOpen(@Body('timeZone') timeZone: unknown, @CurrentViewer() viewer: Viewer) {
    return this.journal.claimAutoOpen(viewer, timeZone);
  }

  @Get('today')
  today(@CurrentViewer() viewer: Viewer): Promise<JournalTodayDto> {
    return this.journal.getToday(viewer);
  }

  @Get('timeline')
  timeline(
    @Query(new ZodValidationPipe(JournalTimelineQuerySchema)) query: JournalTimelineQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<JournalTimelineDto> {
    return this.journal.getTimeline(query, viewer);
  }

  /** 某一天的记录：时间轴按天回看；与 `days/:day` 的 PUT 同路径不同方法 */
  @Get('days/:day')
  getDay(@Param('day') day: string, @CurrentViewer() viewer: Viewer): Promise<JournalDayDto> {
    return this.journal.getDay(day, viewer);
  }

  @Put('days/:day')
  saveDay(
    @Param('day') day: string,
    @Body(new ZodValidationPipe(SaveDayInputSchema)) input: SaveDayInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<DailyEntryDto> {
    return this.journal.saveDay(day, input, viewer);
  }

  @Post('days/:day/checkin')
  @HttpCode(200)
  checkin(
    @Param('day') day: string,
    @Body(new ZodValidationPipe(CheckinInputSchema)) input: CheckinInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<CheckinResultDto> {
    return this.journal.checkin(day, input, viewer);
  }

  @Post('todos')
  createTodo(
    @Body(new ZodValidationPipe(CreateTodoInputSchema)) input: CreateTodoInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<TodoItemDto> {
    return this.journal.createTodo(input, viewer);
  }

  @Patch('todos/:id')
  updateTodo(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateTodoInputSchema)) input: UpdateTodoInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<TodoItemDto> {
    return this.journal.updateTodo(id, input, viewer);
  }

  @Delete('todos/:id')
  @HttpCode(204)
  deleteTodo(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.journal.deleteTodo(id, viewer);
  }

  @Get('templates')
  listTemplates(@CurrentViewer() viewer: Viewer): Promise<DailyTemplateDto[]> {
    return this.journal.listTemplates(viewer);
  }

  @Post('templates')
  createTemplate(
    @Body(new ZodValidationPipe(CreateTemplateInputSchema)) input: CreateTemplateInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<DailyTemplateDto> {
    return this.journal.createTemplate(input, viewer);
  }

  /** 固定两段路径且第二段不是 id，避免与 `templates/:id` 误匹配 */
  @Post('templates/apply')
  @HttpCode(200)
  applyTemplate(
    @Body(new ZodValidationPipe(ApplyTemplateInputSchema)) input: ApplyTemplateInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<DailyEntryDto> {
    return this.journal.applyTemplate(input, viewer);
  }

  @Patch('templates/:id')
  updateTemplate(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateTemplateInputSchema)) input: UpdateTemplateInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<DailyTemplateDto> {
    return this.journal.updateTemplate(id, input, viewer);
  }

  @Delete('templates/:id')
  @HttpCode(204)
  deleteTemplate(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.journal.deleteTemplate(id, viewer);
  }

  @Get('todo-templates')
  listTodoTemplates(@CurrentViewer() viewer: Viewer): Promise<DailyTodoTemplateDto[]> {
    return this.journal.listTodoTemplates(viewer);
  }

  @Post('todo-templates')
  createTodoTemplate(
    @Body(new ZodValidationPipe(CreateTodoTemplateInputSchema)) input: CreateTodoTemplateInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<DailyTodoTemplateDto> {
    return this.journal.createTodoTemplate(input, viewer);
  }

  /** 固定两段路径且第二段不是 id，避免与 `todo-templates/:id` 误匹配 */
  @Post('todo-templates/apply')
  @HttpCode(200)
  applyTodoTemplate(
    @Body(new ZodValidationPipe(ApplyTodoTemplateInputSchema)) input: ApplyTodoTemplateInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ApplyTodoTemplateResultDto> {
    return this.journal.applyTodoTemplate(input, viewer);
  }

  @Patch('todo-templates/:id')
  updateTodoTemplate(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateTodoTemplateInputSchema)) input: UpdateTodoTemplateInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<DailyTodoTemplateDto> {
    return this.journal.updateTodoTemplate(id, input, viewer);
  }

  @Delete('todo-templates/:id')
  @HttpCode(204)
  deleteTodoTemplate(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.journal.deleteTodoTemplate(id, viewer);
  }
}
