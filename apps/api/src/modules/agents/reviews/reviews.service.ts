import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import {
  ReviewReportSchema,
  type AdoptReviewAction,
  type ReviewAction,
  type TrendQuery, type Trends,
  type Viewer,
  type WeeklyReviewDto,
} from '@maple/shared';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { addDays, dayKey, parseDay } from '../../journal/day.util.js';
import { JournalService } from '../../journal/journal.service.js';
import { LlmModelConfigService } from '../../llm/llm-model-config.service.js';
import { SettingsService } from '../../settings/settings.service.js';
import { requireUserId } from '../runtime/agent-context.js';
import { AgentRunner } from '../runtime/agent-runner.js';
import { analysisTask } from './review-analysis.js';
import { buildFacts, localReport, reviewPeriod, type Period } from './review-facts.js';

import { aggregate, trendPeriod, trendTask } from './trends.js';
import { planningContext } from './planning.js';

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly journal: JournalService,
    private readonly settings: SettingsService,
    private readonly models: LlmModelConfigService,
    private readonly runner: AgentRunner,
  ) {}

  private async availability(userId: string): Promise<WeeklyReviewDto['ai']> {
    if (!(await this.settings.isAgentsEnabled())) return 'disabled';
    return (await this.models.hasUsableChatModel(userId)) ? 'ready' : 'unconfigured';
  }

  private async actions(userId: string, weekStart: string): Promise<ReviewAction[]> {
    const rows = await this.prisma.reviewAction.findMany({
      where: { userId, weekStart: parseDay(weekStart)! },
      select: {
        day: true, suggestion: true,
        todo: { select: { id: true, text: true, done: true, userId: true } },
      },
      orderBy: [{ day: 'asc' }, { suggestion: 'asc' }],
    });
    return rows.map(({ day, suggestion, todo }) => ({
      day: dayKey(day), suggestion,
      todo: todo?.userId === userId ? { id: todo.id, text: todo.text, done: todo.done } : null,
    }));
  }

  private async facts(userId: string, period: Period) {
    const noteWhere = { userId, updatedAt: period.activity };
    const postWhere = { space: { ownerId: userId }, updatedAt: period.activity };
    const [entries, notes, posts, noteCount, postCount, previousActions] = await Promise.all([
      this.prisma.dailyEntry.findMany({
        where: { userId, day: period.days },
        select: {
          day: true, contentMd: true, checkedIn: true,
          todos: {
            where: { userId }, select: { text: true, done: true },
            orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          },
        },
      }),
      this.prisma.stickyNote.findMany({
        where: noteWhere, select: { id: true, content: true, updatedAt: true },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 12,
      }),
      this.prisma.post.findMany({
        where: postWhere,
        select: { title: true, slug: true, space: { select: { slug: true } }, updatedAt: true },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 12,
      }),
      this.prisma.stickyNote.count({ where: noteWhere }),
      this.prisma.post.count({ where: postWhere }),
      this.actions(userId, addDays(period.weekStart, -7)),
    ]);
    const facts = buildFacts(period, { entries, notes, posts, noteCount, postCount, previousActions });
    return { facts, previousActions };
  }

  async trends(viewer: Viewer, query: TrendQuery): Promise<Trends> {
    const userId = requireUserId(viewer);
    const period = trendPeriod(query);
    const day = { gte: parseDay(period.from)!, lte: parseDay(period.end)! };
    // 日志只取是否有正文，避免把最多 168 天的长文全部传到应用层。
    const [days, actions, reports, ai] = await Promise.all([
      this.prisma.$queryRaw<Parameters<typeof aggregate>[1]>`
        SELECT e.day, e.checked_in AS "checkedIn", e.content_md ~ '[^[:space:]]' AS "hasLog",
          COALESCE(jsonb_agg(jsonb_build_object('text', t.text, 'done', t.done) ORDER BY t.id)
            FILTER (WHERE t.id IS NOT NULL), '[]'::jsonb) AS todos
        FROM daily_entries e LEFT JOIN todo_items t ON t.entry_id = e.id AND t.user_id = e.user_id
        WHERE e.user_id = ${userId} AND e.day BETWEEN ${day.gte}::date AND ${day.lte}::date
        GROUP BY e.id ORDER BY e.day`,
      this.prisma.reviewAction.findMany({
        where: { userId, day }, select: { day: true, todo: { select: { done: true } } },
      }),
      this.prisma.weeklyReview.findMany({
        where: { userId, weekStart: { ...day, gte: parseDay(period.start)! } },
        select: { weekStart: true, report: true },
      }),
      this.availability(userId),
    ]);
    return aggregate(period, days, actions, new Map(reports.map((row) =>
      [dayKey(row.weekStart), ReviewReportSchema.parse(row.report).summary.slice(0, 260)])), ai);
  }

  async analyzeTrends(viewer: Viewer, query: TrendQuery) {
    const userId = requireUserId(viewer);
    const trends = await this.trends(viewer, query);
    const planning = await planningContext(this.prisma, userId);
    return this.runner.analyze(userId, trendTask(trends, planning));
  }

  async read(viewer: Viewer, day?: string): Promise<WeeklyReviewDto> {
    const userId = requireUserId(viewer);
    const period = reviewPeriod(day);
    const { weekStart, today } = period;
    const [saved, { facts, previousActions }, actions, ai] = await Promise.all([
      this.prisma.weeklyReview.findUnique({
        where: { userId_weekStart: { userId, weekStart: period.days.gte } },
      }),
      this.facts(userId, period),
      this.actions(userId, weekStart),
      this.availability(userId),
    ]);
    return {
      weekStart, today, days: facts.days, stats: facts.stats, ai,
      generatedAt: saved?.generatedAt.toISOString() ?? null,
      changed: Boolean(saved && saved.sourceVersion !== facts.version),
      report: saved ? ReviewReportSchema.parse(saved.report) : localReport(facts),
      actions, previousActions,
    };
  }

  async generate(viewer: Viewer, weekStart: string) {
    const userId = requireUserId(viewer);
    const period = this.requireMonday(weekStart);
    const { facts } = await this.facts(userId, period);
    if (!facts.sources.length) throw new BadRequestException('这周还没有可用于复盘的记录');
    const report = await this.runner.analyze(userId, analysisTask(facts, await planningContext(this.prisma, userId)));
    const key = { userId, weekStart: period.days.gte };
    const data = { report, sourceVersion: facts.version, generatedAt: new Date() };
    await this.prisma.weeklyReview.upsert({
      where: { userId_weekStart: key },
      create: { ...key, ...data },
      update: data,
    });
    return this.read(viewer, weekStart);
  }

  async remove(viewer: Viewer, weekStart: string) {
    const userId = requireUserId(viewer);
    const period = this.requireMonday(weekStart);
    await this.prisma.weeklyReview.deleteMany({ where: { userId, weekStart: period.days.gte } });
    return this.read(viewer, weekStart);
  }

  async adopt(viewer: Viewer, input: AdoptReviewAction) {
    const userId = requireUserId(viewer);
    const { weekStart, day, suggestion } = input;
    const period = this.requireMonday(weekStart);
    const date = parseDay(day);
    if (!date || day < period.today || day < addDays(weekStart, 7) || day > addDays(weekStart, 13)) {
      throw new BadRequestException('请选择复盘周的下一周内、且不早于今天的日期');
    }
    const review = await this.read(viewer, weekStart);
    if (!review.report?.suggestions.includes(suggestion)) {
      throw new ConflictException('复盘建议已变化，请刷新页面后重新选择');
    }
    const key = { userId, weekStart: period.days.gte, suggestion };
    await this.prisma.$transaction(async (tx) => {
      // 先用唯一键占位。双击、重试或跨标签页同时提交都只会追加一次。
      const inserted = await tx.reviewAction.createMany({
        data: [{ ...key, day: date }], skipDuplicates: true,
      });
      if (!inserted.count) return;
      const { entry } = await this.journal.appendTodosInTransaction(tx, userId, date, [{ text: suggestion }]);
      const todo = entry.todos.find((item) =>
        !item.done && !item.startTime && !item.endTime && item.text.trim() === suggestion);
      if (!todo) throw new ConflictException('待办已变化，请刷新页面后重新选择');
      await tx.reviewAction.update({
        where: { userId_weekStart_suggestion: key }, data: { todoId: todo.id },
      });
    });
    return this.read(viewer, weekStart);
  }

  private requireMonday(weekStart: string) {
    const period = reviewPeriod(weekStart);
    if (weekStart !== period.weekStart) throw new BadRequestException('复盘周须从周一开始');
    return period;
  }
}
