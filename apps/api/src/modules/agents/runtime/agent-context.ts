import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ErrorCode, type Viewer } from '@maple/shared';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { planningContext } from '../reviews/planning.js';
import { JournalService } from '../../journal/journal.service.js';
import { KnowledgeSearchService } from '../../knowledge/knowledge-search.service.js';
import { NotesService } from '../../notes/notes.service.js';
import { PostsService } from '../../posts/posts.service.js';
import { SeriesService } from '../../series/series.service.js';
import { UNKNOWN_RUN_ID, type AgentToolContext } from '../tools/tool-context.js';

/**
 * 取当前登录用户 id；未登录一律 401。
 *
 * 智能体没有任何匿名路径（会话 / run / 提案都是按用户隔离的私有数据），
 * 所以「先拿 id」这件事需要一个不会让人忘了抛 401 的单点。
 */
export function requireUserId(viewer: Viewer): string {
  const user = viewer.user;
  if (!viewer.authenticated || !user) {
    throw new UnauthorizedException({
      statusCode: 401,
      code: ErrorCode.UNAUTHORIZED,
      message: '需要登录后才能使用智能体',
    });
  }
  return user.id;
}

/**
 * 工具上下文的组装点。
 *
 * run 与 proposal 确认两条链路都要一个 ctx，而它们的共同红线是同一条：**身份只能来自当前请求的
 * viewer**。把构造收在一个地方，就意味着没有第二处代码能「自己拼一个 ctx」时忘了校验登录态。
 *
 * 这里刻意不接受调用方传进来的 userId —— 它一律从 viewer.user.id 取，避免任何「以参数声明身份」的入口。
 */
@Injectable()
export class AgentContextFactory {
  constructor(
    private readonly journal: JournalService,
    private readonly posts: PostsService,
    private readonly notes: NotesService,
    private readonly series: SeriesService,
    private readonly knowledge: KnowledgeSearchService,
    private readonly prisma: PrismaService,
  ) {}

  create(params: {
    viewer: Viewer;
    runId?: string;
    conversationId?: string | null;
    agentKey: string;
    signal: AbortSignal;
  }): AgentToolContext {
    const userId = requireUserId(params.viewer);
    return {
      viewer: params.viewer,
      userId,
      runId: params.runId ?? UNKNOWN_RUN_ID,
      conversationId: params.conversationId ?? null,
      agentKey: params.agentKey,
      // 领域服务按结构性接口收窄：工具只能碰到这里列出的方法，拿不到整个 JournalService
      services: {
        journal: {
          planning: () => planningContext(this.prisma, userId),
          getToday: (viewer: Viewer) => this.journal.getToday(viewer),
          getDay: (day: string, viewer: Viewer) => this.journal.getDay(day, viewer),
          getTimeline: (query, viewer: Viewer) => this.journal.getTimeline(query, viewer),
          listTodoTemplates: (viewer: Viewer) => this.journal.listTodoTemplates(viewer),
          createTodos: (input, viewer: Viewer) => this.journal.createTodos(input, viewer),
          saveDay: (day: string, input, viewer: Viewer) => this.journal.saveDay(day, input, viewer),
          updateTodo: (id: string, input, viewer: Viewer) => this.journal.updateTodo(id, input, viewer),
          getTodo: (id: string, viewer: Viewer) => this.journal.getTodo(id, viewer),
          deleteTodo: (id: string, viewer: Viewer) => this.journal.deleteTodo(id, viewer),
          checkin: (day: string, input, viewer: Viewer) => this.journal.checkin(day, input, viewer),
          applyTodoTemplate: (input, viewer: Viewer) => this.journal.applyTodoTemplate(input, viewer),
        },
        posts: {
          listActivity: (viewer: Viewer, query) => this.posts.listActivity(viewer, query),
          readContent: (viewer: Viewer, ref, window) =>
            this.posts.readContent(viewer, ref, window),
          // 工具层叫 search，领域层的 searchForAgent 带着「只限自己空间」这层语义：
          // 全站检索是 SearchService 的活儿，智能体拿不到它
          search: (viewer: Viewer, query) => this.posts.searchForAgent(viewer, query),
          list: (viewer: Viewer, query) => this.posts.listForAgent(viewer, query),
        },
        notes: {
          listActivity: (viewer: Viewer, query) => this.notes.listActivity(viewer, query),
          read: (viewer: Viewer, id: string) => this.notes.readForAgent(viewer, id),
        },
        series: {
          read: (viewer: Viewer, ref) => this.series.readForAgent(viewer, ref),
        },
        knowledge: {
          // 领域方法的名字带着「只限本人」语义，与 posts.searchForAgent 同一惯例
          search: (viewer: Viewer, input) => this.knowledge.searchForAgent(viewer, input),
        },
      },
      signal: params.signal,
    };
  }
}
