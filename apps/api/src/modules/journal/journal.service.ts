import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ErrorCode,
  isValidTimeRange,
  MAX_TODOS_PER_DAY,
  type ApplyTemplateInput,
  type ApplyTodoTemplateInput,
  type ApplyTodoTemplateResultDto,
  type CheckinInput,
  type CheckinResultDto,
  type CreateTemplateInput,
  type CreateTodoInput,
  type CreateTodoTemplateInput,
  type CreateTodosInput,
  type CreateTodosItem,
  type CreateTodosResultDto,
  type DailyEntryDto,
  type DailyTemplateDto,
  type DailyTodoTemplateDto,
  type JournalDayDto,
  type JournalStatsDto,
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
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { selectProvidedFields } from '../../common/patch/provided-fields.js';
import { KnowledgeIndexService } from '../knowledge/knowledge-index.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { computeStreak, dayKey, dayRange, parseDay, todayInZone } from './day.util.js';
import {
  ENTRY_SELECT,
  TEMPLATE_SELECT,
  TODO_SELECT,
  TODO_TEMPLATE_SELECT,
  toEntryDto,
  toTemplateDto,
  toTodoDto,
  toTodoTemplateDto,
} from './journal.mapper.js';
import {
  normalizeTemplateItems,
  planTemplateTodos,
  readTemplateItems,
} from './todo-template.util.js';

/**
 * 每日记录读写。
 *
 * 所有读写都以 `userId = viewer.user.id` 收窄，按 id 访问的待办 / 模板一律
 * `findFirst({ id, userId })`，查不到就 404（不泄露存在性，与 series / posts 一致）。
 * 连续天数与「今天」都按 Asia/Shanghai 口径在服务端计算，前端不自算时区。
 */
@Injectable()
export class JournalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgeIndex: KnowledgeIndexService,
  ) {}

  async claimAutoOpen(viewer: Viewer, timeZone: unknown): Promise<{ open: boolean }> {
    if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 100) {
      throw new BadRequestException('无效的时区');
    }
    let day: string;
    try {
      day = todayInZone(new Date(), timeZone);
    } catch {
      throw new BadRequestException('无效的时区');
    }

    // 同一次条件更新完成判断和标记，多端同时进入时只有一个请求能更新成功。
    // 日期只向前推进，避免设备间时区不同导致日期来回切换。
    const today = this.requireDay(day);
    const { count } = await this.prisma.user.updateMany({
      where: {
        id: this.userId(viewer),
        journalAutoOpen: true,
        OR: [{ journalOpenedOn: null }, { journalOpenedOn: { lt: today } }],
      },
      data: { journalOpenedOn: today },
    });
    return { open: count === 1 };
  }

  async getToday(viewer: Viewer): Promise<JournalTodayDto> {
    const userId = this.userId(viewer);
    const today = todayInZone(new Date());
    const entry = await this.prisma.dailyEntry.findUnique({
      where: { userId_day: { userId, day: this.requireDay(today) } },
      select: ENTRY_SELECT,
    });
    return {
      today,
      entry: entry ? toEntryDto(entry) : null,
      stats: await this.buildStats(userId, today),
    };
  }

  /** 某一天的记录（时间轴按天回看）；当天还什么都没写时 entry 为 null */
  async getDay(day: string, viewer: Viewer): Promise<JournalDayDto> {
    const userId = this.userId(viewer);
    const date = this.requireDay(day);
    const entry = await this.prisma.dailyEntry.findUnique({
      where: { userId_day: { userId, day: date } },
      select: ENTRY_SELECT,
    });
    return { day, entry: entry ? toEntryDto(entry) : null };
  }

  /** 时间线：按 day 倒序分页，每条带当日待办 */
  async getTimeline(query: JournalTimelineQuery, viewer: Viewer): Promise<JournalTimelineDto> {
    const userId = this.userId(viewer);
    const [total, rows] = await Promise.all([
      this.prisma.dailyEntry.count({ where: { userId } }),
      this.prisma.dailyEntry.findMany({
        where: { userId },
        orderBy: { day: 'desc' },
        select: ENTRY_SELECT,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items: rows.map(toEntryDto),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  /**
   * @ 引用候选：日期前缀（2026 / 2026-12 / 2026-12-05）按天区间过滤，
   * 其余关键词搜正文与当日待办文本；无关键词返回最近的天。
   * 只回轻字段——日志多时不把全文拖进建议层（getTimeline 内存过滤的规模盲区）。
   */
  async suggestDays(
    viewer: Viewer,
    q: string,
    limit: number,
  ): Promise<{ day: string; hasContent: boolean; todoCount: number }[]> {
    const userId = this.userId(viewer);
    const keyword = q.trim();
    const range = dayRange(keyword);
    const where: Prisma.DailyEntryWhereInput = range
      ? { userId, day: { gte: range.gte, lt: range.lt } }
      : keyword
        ? {
            userId,
            OR: [
              { contentMd: { contains: keyword, mode: 'insensitive' } },
              { todos: { some: { text: { contains: keyword, mode: 'insensitive' } } } },
            ],
          }
        : { userId };
    const rows = await this.prisma.dailyEntry.findMany({
      where,
      orderBy: { day: 'desc' },
      take: limit,
      select: { day: true, contentMd: true, _count: { select: { todos: true } } },
    });
    return rows.map((row) => ({
      day: dayKey(row.day),
      hasContent: row.contentMd.trim().length > 0,
      todoCount: row._count.todos,
    }));
  }

  /** 按正文比对，打卡和待办更新不触发冲突。保留未传基准的既有调用方式。 */
  private async writeContent(
    userId: string, day: Date, data: { contentMd: string; templateId?: string }, previous?: string,
  ): Promise<DailyEntryDto> {
    const where = { userId_day: { userId, day } };
    const entry = previous === undefined
      ? await this.prisma.dailyEntry.upsert({
          where, create: { userId, day, ...data }, update: data, select: ENTRY_SELECT,
        })
      : await this.prisma.$transaction(async (tx) => {
          if (!previous) {
            await tx.dailyEntry.createMany({ data: [{ userId, day }], skipDuplicates: true });
          }
          // 原子条件更新避免并发覆盖。重复提交已保存的正文也视为成功。
          const result = await tx.dailyEntry.updateMany({
            where: { userId, day, contentMd: { in: [previous, data.contentMd] } }, data,
          });
          if (!result.count) throw new ConflictException('日志已在其他位置更新，请核对两份内容后再保存');
          return tx.dailyEntry.findUniqueOrThrow({ where, select: ENTRY_SELECT });
        });
    this.knowledgeIndex.schedule('journal', entry.id);
    return toEntryDto(entry);
  }

  /** 正文允许清空；不改动打卡与 templateId。 */
  async saveDay(day: string, input: SaveDayInput, viewer: Viewer): Promise<DailyEntryDto> {
    return this.writeContent(this.userId(viewer), this.requireDay(day), { contentMd: input.contentMd }, input.previousContentMd);
  }

  /** 打卡 / 取消打卡：返回当天记录 + 重算统计 */
  async checkin(day: string, input: CheckinInput, viewer: Viewer): Promise<CheckinResultDto> {
    const userId = this.userId(viewer);
    const date = this.requireDay(day);
    const checkedInAt = input.checkedIn ? new Date() : null;
    const entry = await this.prisma.dailyEntry.upsert({
      where: { userId_day: { userId, day: date } },
      create: { userId, day: date, checkedIn: input.checkedIn, checkedInAt },
      update: { checkedIn: input.checkedIn, checkedInAt },
      select: ENTRY_SELECT,
    });
    return {
      entry: toEntryDto(entry),
      stats: await this.buildStats(userId, todayInZone(new Date())),
    };
  }

  /** 新建待办：需要时先 upsert 当日记录；超过单日上限返回 400 */
  async createTodo(input: CreateTodoInput, viewer: Viewer): Promise<TodoItemDto> {
    const userId = this.userId(viewer);
    const date = this.requireDay(input.day);
    const entry = await this.prisma.dailyEntry.upsert({
      where: { userId_day: { userId, day: date } },
      create: { userId, day: date },
      update: {},
      select: { id: true, _count: { select: { todos: true } } },
    });

    if (entry._count.todos >= MAX_TODOS_PER_DAY) {
      throw this.badRequest(`单日待办最多 ${MAX_TODOS_PER_DAY} 条`);
    }

    const todo = await this.prisma.todoItem.create({
      data: {
        userId,
        entryId: entry.id,
        text: input.text,
        sortOrder: entry._count.todos,
        startTime: input.startTime ?? null,
        endTime: input.endTime ?? null,
      },
      select: TODO_SELECT,
    });
    return toTodoDto(todo);
  }

  /**
   * 更新待办：PATCH 语义，只写显式提供的字段；done 变化时同步 doneAt。
   * 时间段可以单独清空（显式传 null）；只改一端时拿库里的另一端合并后再校验区间。
   */
  async updateTodo(id: string, input: UpdateTodoInput, viewer: Viewer): Promise<TodoItemDto> {
    const userId = this.userId(viewer);
    const current = await this.prisma.todoItem.findFirst({
      where: { id, userId },
      select: { id: true, startTime: true, endTime: true },
    });
    if (!current) {
      throw this.notFound('待办不存在');
    }

    const patch = selectProvidedFields(input);
    const data: Prisma.TodoItemUncheckedUpdateInput = {};
    if (patch.text !== undefined) data.text = patch.text;
    if (patch.sortOrder !== undefined) data.sortOrder = patch.sortOrder;
    if (patch.startTime !== undefined) data.startTime = patch.startTime;
    if (patch.endTime !== undefined) data.endTime = patch.endTime;
    if (patch.done !== undefined) {
      data.done = patch.done;
      data.doneAt = patch.done ? new Date() : null;
    }

    if (
      !isValidTimeRange({
        startTime: patch.startTime !== undefined ? patch.startTime : current.startTime,
        endTime: patch.endTime !== undefined ? patch.endTime : current.endTime,
      })
    ) {
      throw this.badRequest('结束时刻不能早于开始时刻');
    }

    const todo = await this.prisma.todoItem.update({ where: { id }, data, select: TODO_SELECT });
    return toTodoDto(todo);
  }

  async deleteTodo(id: string, viewer: Viewer): Promise<void> {
    const userId = this.userId(viewer);
    await this.requireOwnTodo(id, userId);
    await this.prisma.todoItem.delete({ where: { id } });
  }

  /**
   * 读单条待办：供提案摘要把 id 解析成可读文本。
   * 与 requireOwnTodo 不同，这里查不到（含越权）返回 null 而不抛 404 —— 纯展示链路，不能让摘要生成把提案流程带崩。
   */
  async getTodo(id: string, viewer: Viewer): Promise<TodoItemDto | null> {
    const userId = this.userId(viewer);
    const todo = await this.prisma.todoItem.findFirst({
      where: { id, userId },
      select: TODO_SELECT,
    });
    return todo ? toTodoDto(todo) : null;
  }

  async listTemplates(viewer: Viewer): Promise<DailyTemplateDto[]> {
    const userId = this.userId(viewer);
    const rows = await this.prisma.dailyTemplate.findMany({
      where: { userId },
      // 默认模板排最前，其余按创建时间
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: TEMPLATE_SELECT,
    });
    return rows.map(toTemplateDto);
  }

  async createTemplate(input: CreateTemplateInput, viewer: Viewer): Promise<DailyTemplateDto> {
    const userId = this.userId(viewer);
    const template = await this.prisma.dailyTemplate.create({
      data: { userId, name: input.name, contentMd: input.contentMd },
      select: TEMPLATE_SELECT,
    });
    return toTemplateDto(template);
  }

  /** 更新模板：isDefault=true 时在同一事务内清除其它默认，保证「只有一个默认」 */
  async updateTemplate(
    id: string,
    input: UpdateTemplateInput,
    viewer: Viewer,
  ): Promise<DailyTemplateDto> {
    const userId = this.userId(viewer);
    await this.requireOwnTemplate(id, userId);

    const patch = selectProvidedFields(input);
    const template = await this.prisma.$transaction(async (tx) => {
      if (patch.isDefault === true) {
        await tx.dailyTemplate.updateMany({
          where: { userId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      const data: Prisma.DailyTemplateUncheckedUpdateInput = {};
      if (patch.name !== undefined) data.name = patch.name;
      if (patch.contentMd !== undefined) data.contentMd = patch.contentMd;
      if (patch.isDefault !== undefined) data.isDefault = patch.isDefault;

      return tx.dailyTemplate.update({ where: { id }, data, select: TEMPLATE_SELECT });
    });
    return toTemplateDto(template);
  }

  async deleteTemplate(id: string, viewer: Viewer): Promise<void> {
    const userId = this.userId(viewer);
    await this.requireOwnTemplate(id, userId);
    // 已套用过该模板的记录由外键 onDelete: SetNull 自动置空 templateId
    await this.prisma.dailyTemplate.delete({ where: { id } });
  }

  /** 把模板正文覆盖写入某一天（upsert），并记下 templateId 作溯源 */
  async applyTemplate(input: ApplyTemplateInput, viewer: Viewer): Promise<DailyEntryDto> {
    const userId = this.userId(viewer);
    const date = this.requireDay(input.day);
    const template = await this.prisma.dailyTemplate.findFirst({
      where: { id: input.templateId, userId },
      select: { id: true, contentMd: true },
    });
    if (!template) {
      throw this.notFound('模板不存在');
    }

    return this.writeContent(userId, date, {
      contentMd: template.contentMd, templateId: template.id,
    }, input.previousContentMd);
  }

  /* ---------------------------- 待办模板 ---------------------------- */

  async listTodoTemplates(viewer: Viewer): Promise<DailyTodoTemplateDto[]> {
    const userId = this.userId(viewer);
    const rows = await this.prisma.dailyTodoTemplate.findMany({
      where: { userId },
      // 默认模板排最前，其余按创建时间
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: TODO_TEMPLATE_SELECT,
    });
    return rows.map(toTodoTemplateDto);
  }

  async createTodoTemplate(
    input: CreateTodoTemplateInput,
    viewer: Viewer,
  ): Promise<DailyTodoTemplateDto> {
    const userId = this.userId(viewer);
    const template = await this.prisma.dailyTodoTemplate.create({
      data: {
        userId,
        name: input.name,
        // 写入前统一去空格 / 去空行 / 去重，避免脏条目被反复套用
        items: normalizeTemplateItems(input.items),
      },
      select: TODO_TEMPLATE_SELECT,
    });
    return toTodoTemplateDto(template);
  }

  /** 更新待办模板：isDefault=true 时在同一事务内清除其它默认，保证「只有一个默认」 */
  async updateTodoTemplate(
    id: string,
    input: UpdateTodoTemplateInput,
    viewer: Viewer,
  ): Promise<DailyTodoTemplateDto> {
    const userId = this.userId(viewer);
    await this.requireOwnTodoTemplate(id, userId);

    const patch = selectProvidedFields(input);
    const template = await this.prisma.$transaction(async (tx) => {
      if (patch.isDefault === true) {
        await tx.dailyTodoTemplate.updateMany({
          where: { userId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      const data: Prisma.DailyTodoTemplateUncheckedUpdateInput = {};
      if (patch.name !== undefined) data.name = patch.name;
      if (patch.items !== undefined) data.items = normalizeTemplateItems(patch.items);
      if (patch.isDefault !== undefined) data.isDefault = patch.isDefault;

      return tx.dailyTodoTemplate.update({ where: { id }, data, select: TODO_TEMPLATE_SELECT });
    });
    return toTodoTemplateDto(template);
  }

  async deleteTodoTemplate(id: string, viewer: Viewer): Promise<void> {
    const userId = this.userId(viewer);
    await this.requireOwnTodoTemplate(id, userId);
    // 只删模板本身；已经套用出去的待办属于当天记录，不受影响
    await this.prisma.dailyTodoTemplate.delete({ where: { id } });
  }

  /**
   * 把待办模板的条目追加到某一天（不覆盖当天已有待办）。
   *
   * - 追加而非覆盖：当天已有「文本与时间段都相同且未完成」的待办会跳过，重复点击不会堆叠；
   * - 条目携带的起止时刻一并写入，当天同名的并行安排（时间不同）不受影响；
   * - 合并后超过单日上限直接 400，整批不写入；
   * - 取当天待办 → 计划 → 批量新建 → 回读都在同一事务内，避免并发下顺序错乱。
   */
  async applyTodoTemplate(
    input: ApplyTodoTemplateInput,
    viewer: Viewer,
  ): Promise<ApplyTodoTemplateResultDto> {
    const userId = this.userId(viewer);
    const date = this.requireDay(input.day);
    const template = await this.prisma.dailyTodoTemplate.findFirst({
      where: { id: input.templateId, userId },
      select: { id: true, items: true },
    });
    if (!template) {
      throw this.notFound('待办模板不存在');
    }

    return this.appendTodos(userId, date, readTemplateItems(template.items));
  }

  /**
   * 批量新建待办：追加到某一天（不覆盖当天已有待办）。
   *
   * 与套用待办模板共用同一套追加语义：文本与时间段都相同的未完成项自动跳过，
   * 合并后超过单日上限整批不写入。取当天待办 → 计划 → 批量新建 → 回读都在同一事务内。
   */
  async createTodos(input: CreateTodosInput, viewer: Viewer): Promise<CreateTodosResultDto> {
    const userId = this.userId(viewer);
    const date = this.requireDay(input.day);
    return this.appendTodos(userId, date, input.items);
  }

  /**
   * 把一批待办追加到某一天（套用模板与批量新建共用）。
   *
   * - 追加而非覆盖：当天已有「文本与时间段都相同且未完成」的待办会跳过，重复提交不会堆叠；
   * - 条目携带的起止时刻一并写入，当天同名的并行安排（时间不同）不受影响；
   * - 合并后超过单日上限直接 400，整批不写入；
   * - 取当天待办 → 计划 → 批量新建 → 回读都在同一事务内，避免并发下顺序错乱。
   */
  private async appendTodos(
    userId: string,
    date: Date,
    items: readonly CreateTodosItem[],
  ): Promise<CreateTodosResultDto> {
    return this.prisma.$transaction((tx) => this.appendTodosInTransaction(tx, userId, date, items));
  }

  /** 复盘采纳时，创建待办和建立回访关联必须同时成功。 */
  async appendTodosInTransaction(
    tx: Prisma.TransactionClient,
    userId: string,
    date: Date,
    items: readonly CreateTodosItem[],
  ): Promise<CreateTodosResultDto> {
    const dailySelect = {
      id: true,
      todos: {
        select: { text: true, done: true, sortOrder: true, startTime: true, endTime: true },
      },
    } as const;

    // 先读、不存在再 upsert：已有记录时不因空 update 白白刷新 updatedAt
    const existing = await tx.dailyEntry.findUnique({
      where: { userId_day: { userId, day: date } },
      select: dailySelect,
    });
    const daily =
      existing ??
      (await tx.dailyEntry.upsert({
        where: { userId_day: { userId, day: date } },
        create: { userId, day: date },
        update: {},
        select: dailySelect,
      }));

    const plan = planTemplateTodos(items, daily.todos);
    if (daily.todos.length + plan.toCreate.length > MAX_TODOS_PER_DAY) {
      throw this.badRequest(`单日待办最多 ${MAX_TODOS_PER_DAY} 条`);
    }

    if (plan.toCreate.length > 0) {
      // 新条目接在当天最后一条之后，不打乱已有顺序
      const base = daily.todos.reduce((max, todo) => Math.max(max, todo.sortOrder + 1), 0);
      await tx.todoItem.createMany({
        data: plan.toCreate.map((item, index) => {
          const done = item.done === true;
          return {
            userId,
            entryId: daily.id,
            text: item.text,
            startTime: item.startTime ?? null,
            endTime: item.endTime ?? null,
            done,
            doneAt: done ? new Date() : null,
            sortOrder: base + index,
          };
        }),
      });
    }

    const entry = await tx.dailyEntry.findUniqueOrThrow({
      where: { id: daily.id },
      select: ENTRY_SELECT,
    });
    return {
      entry: toEntryDto(entry),
      added: plan.toCreate.length,
      skipped: plan.skipped,
    };
  }

  /* ------------------------------ 内部工具 ------------------------------ */

  private async buildStats(userId: string, today: string): Promise<JournalStatsDto> {
    const todayDate = this.requireDay(today);
    const [checkedRows, totalDays, todayTodos] = await Promise.all([
      this.prisma.dailyEntry.findMany({
        where: { userId, checkedIn: true },
        select: { day: true },
        orderBy: { day: 'asc' },
      }),
      this.prisma.dailyEntry.count({ where: { userId } }),
      this.prisma.todoItem.findMany({
        where: { userId, entry: { day: todayDate } },
        select: { done: true },
      }),
    ]);

    const { current, longest } = computeStreak(
      checkedRows.map((row) => dayKey(row.day)),
      today,
    );
    const done = todayTodos.filter((todo) => todo.done).length;

    return {
      currentStreak: current,
      longestStreak: longest,
      totalDays,
      todosDoneToday: done,
      todosOpenToday: todayTodos.length - done,
    };
  }

  private userId(viewer: Viewer): string {
    // 路由整体挂了 SessionGuard，到这里必然已登录
    return viewer.user!.id;
  }

  private requireDay(day: string): Date {
    const date = parseDay(day);
    if (!date) {
      throw this.badRequest('日期不合法，应为真实存在的 YYYY-MM-DD');
    }
    return date;
  }

  private async requireOwnTodo(id: string, userId: string): Promise<void> {
    const todo = await this.prisma.todoItem.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!todo) {
      throw this.notFound('待办不存在');
    }
  }

  private async requireOwnTemplate(id: string, userId: string): Promise<void> {
    const template = await this.prisma.dailyTemplate.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!template) {
      throw this.notFound('模板不存在');
    }
  }

  private async requireOwnTodoTemplate(id: string, userId: string): Promise<void> {
    const template = await this.prisma.dailyTodoTemplate.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!template) {
      throw this.notFound('待办模板不存在');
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
