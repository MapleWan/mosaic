import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { ServerResponse } from 'node:http';
import {
  AGENT_SSE_HEARTBEAT,
  AgentChatInputSchema,
  AgentConversationListQuerySchema,
  AgentProposalApproveInputSchema,
  AgentProposalDecisionInputSchema,
  ErrorCode,
  UpdateAgentConversationModelInputSchema,
  UpdateAgentConversationTitleInputSchema,
  type AgentCatalogDto,
  type AgentChatInput,
  type AgentConversationDetailDto,
  type AgentConversationListDto,
  type AgentConversationListQuery,
  type AgentConversationModelDto,
  type AgentConversationTitleDto,
  type AgentProposalApproveInput,
  type AgentProposalDecisionInput,
  type AgentProposalDto,
  type AgentRunDto,
  type AgentStreamEvent,
  type AgentUsageDto,
  type MentionSuggestDto,
  type UpdateAgentConversationModelInput,
  type UpdateAgentConversationTitleInput,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AGENT_CHAT_THROTTLE } from '../../common/throttle/throttle-policy.js';
import { AgentsEnabledGuard } from './agents-enabled.guard.js';
import { AgentsService } from './agents.service.js';
import { MentionSuggestService } from './mention-suggest.service.js';
import { AgentBusyError } from './runtime/agent-runner.js';

/**
 * 智能体端点。全部要求登录，且整条路径受站点总开关控制（关掉即 404）。
 *
 * `POST /chat` 是本仓库第一个流式端点，它的错误处理规则和其余 JSON 端点不同：
 * **能在开跑前判出来的失败，一律以普通 JSON 错误返回**（401 / 404 / 429 / 503），
 * 只有真正进了图之后才可能出的错才用 `run.failed` 事件表达。前端因此不需要
 * 「对着一条已经打开的流猜错误」，也不必处理服务端在 200 流里回 429 的怪异情形。
 */
@Controller('agents')
@UseGuards(SessionGuard, AgentsEnabledGuard)
export class AgentsController {
  constructor(
    private readonly agents: AgentsService,
    private readonly mentionSuggest: MentionSuggestService,
  ) {}

  @Get('catalog')
  catalog(@CurrentViewer() viewer: Viewer): Promise<AgentCatalogDto> {
    return this.agents.getCatalog(viewer);
  }

  /**
   * @ 引用的候选（文章 / 日志 / 今日待办）。
   *
   * 输入框里每敲一个字符都会打这里，不进 AGENT_CHAT_THROTTLE 的重预算：
   * 它只读既有服务的归属收窄结果，不碰模型。关键词超长同样截断而不是 400：
   * 前端 debounce 前的中间态不该把会话输入框弄成报错现场。
   */
  @Get('mention-suggest')
  suggest(
    @Query('q') q: string | undefined,
    @CurrentViewer() viewer: Viewer,
  ): Promise<MentionSuggestDto> {
    return this.mentionSuggest.suggest(viewer, (q ?? '').slice(0, 100));
  }

  /**
   * SSE 对话。手写 `res.write` 而不用 `@Sse()`：后者由 RxJS 驱动且会把返回值当
   * `message` 事件包一层，我们要的是 `event: <类型名>` 与自管的 `id:` 序号。
   */
  @Post('chat')
  @HttpCode(200)
  @Throttle(AGENT_CHAT_THROTTLE)
  async chat(
    @Body(new ZodValidationPipe(AgentChatInputSchema)) input: AgentChatInput,
    @CurrentViewer() viewer: Viewer,
    @Res() res: ServerResponse,
  ): Promise<void> {
    return this.streamRun({
      res,
      fallbackConversationId: input.conversationId ?? '',
      // chat 到不了「一个事件都没发」这条路（runner 承诺至少落一个终止事件），兜底补 run.failed
      emptyExit: 'run-failed',
      run: (send, signal) =>
        this.agents
          .chat({
            viewer,
            message: input.message,
            attachments: input.attachments,
            conversationId: input.conversationId,
            agentKey: input.agentKey,
            modelConfigId: input.modelConfigId,
            pageContext: input.pageContext,
            mentions: input.mentions,
            signal,
            onEvent: send,
          })
          .then(() => true),
    });
  }

  /**
   * 提案定论后的总结流：把决策结果回喂给模型，接着同一条会话补一句收口。
   *
   * 没有需要总结的决策（还有 pending / 都回喂过）时回 204 空响应：这是正常分支，
   * 不该让前端对着一条开了一半的流猜错误。前端在每次批准 / 拒绝后都调这里，
   * 「要不要总结」的判断全部留在服务端。
   */
  @Post('conversations/:id/proposals/settle')
  @HttpCode(200)
  @Throttle(AGENT_CHAT_THROTTLE)
  settle(
    @Param('id') id: string,
    @CurrentViewer() viewer: Viewer,
    @Res() res: ServerResponse,
  ): Promise<void> {
    requireId(id, '没有找到这个会话');
    return this.streamRun({
      res,
      fallbackConversationId: id,
      emptyExit: 'no-content',
      run: (send, signal) => this.agents.settleProposals(viewer, id, { signal, onEvent: send }),
    });
  }

  /**
   * 两个流式端点共用的 SSE 管道：懒开流（开跑前的失败仍是普通 JSON 错误）、
   * 心跳保活、断连 abort。关页 / 关掉浮层 = 断流，run 以 cancelled 收尾。
   *
   * `run` 返回 false = 服务端判定本轮没有开跑；`emptyExit` 决定一个事件都没发时
   * 怎么收尾：'no-content' 回 204，'run-failed' 补一条终止事件后正常关流。
   */
  private async streamRun(options: {
    res: ServerResponse;
    fallbackConversationId: string;
    run: (send: (event: AgentStreamEvent) => void, signal: AbortSignal) => Promise<boolean | void>;
    emptyExit: 'run-failed' | 'no-content';
  }): Promise<void> {
    const { res, fallbackConversationId, run, emptyExit } = options;
    const controller = new AbortController();
    res.once('close', () => controller.abort());

    let opened = false;
    let seq = 0;
    let heartbeat: NodeJS.Timeout | undefined;
    const send = (event: AgentStreamEvent): void => {
      if (!opened) {
        // 走到这里说明开跑前的检查全过了，才允许占用一个 SSE 连接
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          // no-transform：别让中间层（Next / nginx）压缩或缓冲这个流
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          // 前置 nginx 即便没读到全局配置也不缓冲（deploy.md 里另有 proxy_buffering off）
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders();
        opened = true;
        heartbeat = setInterval(() => {
          res.write(`event: ${AGENT_SSE_HEARTBEAT}\ndata: {}\n\n`);
        }, HEARTBEAT_MS);
      }
      seq += 1;
      res.write(formatFrame(seq, event));
    };

    try {
      const started = await run(send, controller.signal);
      if (!opened) {
        if (emptyExit === 'no-content' || started === false) {
          res.writeHead(204);
          res.end();
          return;
        }
        // 到不了这里才对：runner 承诺至少落一个终止事件。真发生了也要给流一个结尾，
        // 否则客户端会一直等到代理超时，比一个明确的失败更难排。
        send({
          type: 'run.failed',
          runId: null,
          conversationId: fallbackConversationId,
          code: ErrorCode.INTERNAL_ERROR,
          message: '智能体刚才没能完成，稍后再试一次',
        });
      }
    } catch (error) {
      if (!opened) {
        // 并发闸门要带 Retry-After，其余交给全局异常过滤器写成标准错误体
        if (error instanceof AgentBusyError) {
          res.setHeader('Retry-After', String(error.retryAfterSeconds));
        }
        throw error;
      }
      send({
        type: 'run.failed',
        runId: null,
        conversationId: fallbackConversationId,
        code: ErrorCode.INTERNAL_ERROR,
        message: '智能体刚才没能完成，稍后再试一次',
      });
    } finally {
      if (heartbeat) {
        clearInterval(heartbeat);
      }
      // 只在已经接管响应时由这里收尾。无条件 end() 会把重抛的错误变成 200 空 body：
      // finally 先于过滤器执行，等过滤器再调 res.json() 时已经是 ERR_HTTP_HEADERS_SENT。
      if (opened && !res.writableEnded) {
        res.end();
      }
    }
  }

  @Get('conversations')
  conversations(
    @Query(new ZodValidationPipe(AgentConversationListQuerySchema)) query: AgentConversationListQuery,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AgentConversationListDto> {
    return this.agents.listConversations(viewer, query);
  }

  /** 会话回放：runs 正序，每条带步骤轨迹与提案 */
  @Get('conversations/:id')
  conversation(
    @Param('id') id: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AgentConversationDetailDto> {
    requireId(id, '没有找到这个会话');
    return this.agents.getConversation(viewer, id);
  }

  /**
   * 记住这条会话用哪个模型。
   *
   * 模型是会话的属性而不是全局偏好：多条会话并行时，各自用哪个模型才不会互相踩。
   * body 里的 modelConfigId 必填（可显式为 null = 改回跟随默认模型），
   * 不传字段与传 null 语义不同，不给「不传」留歧义。
   */
  @Patch('conversations/:id/model')
  updateConversationModel(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateAgentConversationModelInputSchema))
    body: UpdateAgentConversationModelInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AgentConversationModelDto> {
    requireId(id, '没有找到这个会话');
    return this.agents.updateConversationModel(viewer, id, body.modelConfigId);
  }

  /**
   * 改会话标题。
   *
   * 标题默认取首条提问的截断，用户可以改成自己看得懂的名字；
   * 留空就是「未命名会话」，不会被自动改回首条提问。
   */
  @Patch('conversations/:id/title')
  updateConversationTitle(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateAgentConversationTitleInputSchema))
    body: UpdateAgentConversationTitleInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AgentConversationTitleDto> {
    requireId(id, '没有找到这个会话');
    return this.agents.updateConversationTitle(viewer, id, body.title);
  }

  /**
   * 删掉一条会话，连同它的对话内容。
   *
   * 204 无正文：删干净了就不需要回什么，前端只需把这一条从列表里拿掉。
   */
  @Delete('conversations/:id')
  @HttpCode(204)
  async deleteConversation(
    @Param('id') id: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<void> {
    requireId(id, '没有找到这个会话');
    await this.agents.deleteConversation(viewer, id);
  }

  /** 停止一条正在跑的 run（幂等，已结束的只回当前状态） */
  @Post('runs/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<AgentRunDto> {
    requireId(id, '没有找到这次运行');
    return this.agents.cancelRun(viewer, id);
  }

  @Get('proposals')
  proposals(@CurrentViewer() viewer: Viewer): Promise<AgentProposalDto[]> {
    return this.agents.listProposals(viewer);
  }

  @Post('proposals/:id/approve')
  @HttpCode(200)
  approve(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AgentProposalApproveInputSchema)) body: AgentProposalApproveInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AgentProposalDto> {
    requireId(id, '没有找到这条提案');
    return this.agents.approveProposal(viewer, id, body.resolution);
  }

  @Post('proposals/:id/reject')
  @HttpCode(200)
  reject(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AgentProposalDecisionInputSchema)) body: AgentProposalDecisionInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AgentProposalDto> {
    requireId(id, '没有找到这条提案');
    return this.agents.rejectProposal(viewer, id, body.note);
  }

  @Get('usage')
  usage(@CurrentViewer() viewer: Viewer): Promise<AgentUsageDto> {
    return this.agents.getUsage(viewer);
  }
}

/**
 * 一帧 SSE。
 *
 * `id:` 让浏览器的事件序号可见（`EventSource` 会带 `Last-Event-ID` 重连），但本端点
 * **不支持断线续传**：POST + fetch 流不会自动重连，事件也没有服务端缓冲。真需要续传时，
 * 靠的是「run 已经落库 → 重新 GET /conversations/:id 回放」，而不是重放这条流。
 */
function formatFrame(seq: number, event: AgentStreamEvent): string {
  return `id: ${seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** 长工具调用期间没有任何字节流出，中间层会掐连接；心跳只保活，前端忽略即可 */
const HEARTBEAT_MS = 15_000;

/**
 * 形态不对的 id 直接 404，不去查库：
 * 既省一次必然落空的查询，也让「随便填个字符串」与「填了别人的 cuid」得到同一个响应。
 */
function requireId(value: string, message: string): void {
  if (!/^c[a-z0-9]{20,32}$/.test(value)) {
    throw new NotFoundException({ statusCode: 404, code: ErrorCode.NOT_FOUND, message });
  }
}
