import { Logger } from '@nestjs/common';
import { AIMessage, BaseMessage } from '@langchain/core/messages';
import { createMiddleware } from 'langchain';
import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import { DIRECT_AGENT, findAgentDefinition } from '../../registry/index.js';
import { createRegistryAgent } from '../../registry/create-agent.js';
import { SUPERVISOR_AGENT_KEY } from '../../registry/supervisor/supervisor.prompt.js';
import { BUDGET_STOP_MESSAGE } from '../../runtime/budget.js';
import { emitEvent, type GraphWriter } from '../events.js';
import { readMessageUsage } from '../usage.js';
import { HISTORY_IMAGE_LIMIT, limitHistoryImages, trimMessages } from '../trim.js';
import {
  DIRECT_PLAN_TARGET,
  type PendingProposalInput,
  type SupervisorStateType,
} from '../supervisor.state.js';
import type { SupervisorRunDeps } from '../deps.js';

/**
 * worker：执行被选中的智能体，并把它的流式输出接回外层 SSE。
 *
 * 三件关键事，都是 spike 实测出来的行为，改动前请先重跑验证：
 *
 * 1. **内层 agent 不给 checkpointer**。会话记忆由外层编排图（thread_id = conversationId）唯一承担；
 *    内外共用同一个 thread_id 双写 checkpoint 会撞命名空间，各写一份又会让两边历史漂移。
 *    于是每次都要把外层已裁剪的历史显式喂进内层，代价是多花 token，换来的是「谁能回放」只有一个答案。
 *
 * 2. **工具事件不用这里转发**。内层工具的 `runtime.writer` 通过 AsyncLocalStorage 冒泡到外层图的
 *    custom 流，已经出现过一次；这里再发一遍前端就会看到重复的 tool.call。
 *    反过来，内层的 messages 流**不会**自动进外层，所以正文 token 必须由本节点逐段转发。
 *
 * 3. **只把纯正文写回外层 state**，丢掉工具往返。下一轮涉及事实的问题本来就被 system prompt 要求
 *    重新调工具取数，把上一轮的 ToolMessage 留在历史里只会让上下文单调膨胀，还有把旧数据当事实复述的风险。
 *
 * 4. **写工具只登记候选，不执行**。子智能体调用写工具时拿到的是一条候选写操作，
 *    本节点把它收进 `pendingProposals` 交给 propose 节点落成提案记录；
 *    真正的写入要等用户点「批准执行」。主智能体没有写工具，因此这条路径对它恒为空。
 */
const logger = new Logger('AgentWorker');

export function createWorkerNode(deps: SupervisorRunDeps) {
  return async (state: SupervisorStateType, config?: LangGraphRunnableConfig) => {
    const plan = state.plan ?? { next: DIRECT_PLAN_TARGET };
    const definition = resolveTarget(plan.next);
    // 工具实例闭包引用的是同一个 ctx，改这一行就等于给本轮所有工具事件换了归属
    deps.ctx.agentKey = definition.key;

    const writer = config?.writer;
    emitEvent(writer, { type: 'agent.started', agentKey: definition.key, title: definition.title });
    await deps.audit.step({
      agentKey: definition.key,
      kind: 'handoff',
      args: { from: SUPERVISOR_AGENT_KEY, next: plan.next, instruction: plan.instruction ?? null },
    });

    // 本轮产生的待确认写操作：写工具只登记候选，真正执行发生在用户批准之后
    const proposals: PendingProposalInput[] = [];

    const agent = createRegistryAgent({
      definition,
      model: deps.model,
      ctx: deps.ctx,
      middleware: [createBudgetMiddleware(deps, definition.key)],
      onProposal: (candidate) => {
        proposals.push({
          toolKey: candidate.toolKey,
          args: candidate.args,
          summary: candidate.summary,
          interaction: candidate.interaction ?? null,
          idempotencyKey: candidate.idempotencyKey,
        });
      },
    });

    // 先限图再裁文本：图片按固定成本计预算，带图的历史才不会整条被挤出窗口（下一轮就「忘了」图）
    const history = trimMessages(
      limitHistoryImages(state.messages, HISTORY_IMAGE_LIMIT),
      definition.modelPolicy.maxContextChars,
    );
    const groups = new AnswerGroups(deps.ctx.runId, definition.key);

    try {
      const streamed = await agent.stream(
        { messages: history },
        {
          streamMode: ['messages'],
          signal: deps.ctx.signal,
          // 内层每一步（模型调用、工具节点）都算一格 recursionLimit，预算中间件应当在它之前命中。
          // +4 是底线：一次工具往返就吃掉两格，给少了用户看到的是 GraphRecursionError 而不是回答。
          recursionLimit: deps.budget.limitsSnapshot.maxSteps * 2 + 4,
        },
      );
      for await (const entry of streamed) {
        const message = readStreamMessage(entry);
        if (!message) {
          continue;
        }
        const type = message.getType?.();
        if (type === 'ai') {
          groups.pushText(writer, extractText(message.content));
        } else if (type === 'tool') {
          // 一次工具往返结束：之前那组正文封口，下一段属于新的一条助手消息
          groups.seal();
        }
      }
    } catch (error) {
      if (deps.ctx.signal.aborted) {
        // 客户端断开属于正常收尾，剩下的正文交给外层继续落库
        logger.debug(`run=${deps.ctx.runId} 中途取消：${describe(error)}`);
      } else {
        throw error;
      }
    }
    groups.seal();

    const stop = deps.budget.check();
    if (stop !== null && !deps.ctx.signal.aborted) {
      // 触顶说明接到回复尾部，与正文同一条气泡，前端不用为它单独排版
      groups.appendNote(writer, `\n\n${BUDGET_STOP_MESSAGE[stop]}`);
    }

    const parts = groups.parts();
    return {
      messages: parts.map((text) => new AIMessage({ content: text })),
      activeAgent: definition.key,
      answer: parts.join('\n\n'),
      pendingProposals: proposals,
    };
  };
}

/** 一期只有 direct 一个落点：未知 key 一律回落到主智能体，不让路由结论把 run 打挂 */
function resolveTarget(next: string) {
  if (next === DIRECT_PLAN_TARGET) {
    return DIRECT_AGENT;
  }
  return findAgentDefinition(next) ?? DIRECT_AGENT;
}

/**
 * 预算闸门。
 *
 * `wrapModelCall` 每次模型调用触发一次，是唯一能同时看到「即将花一格」和「实际花了多少」的位置。
 * 触顶时返回一条**不带 tool_calls 的空 AIMessage**：ReAct 循环判定没有待执行工具即收敛到 end，
 * 比抛异常干净（异常会让整个 run 失败，而我们要的是「把已经生成的部分给用户」）。
 */
function createBudgetMiddleware(deps: SupervisorRunDeps, agentKey: string) {
  return createMiddleware({
    name: 'agentBudget',
    wrapModelCall: async (request, handler) => {
      if (deps.budget.check() !== null) {
        return new AIMessage({ content: '' });
      }
      const startedAt = Date.now();
      deps.budget.reserveStep();
      const response = await handler(request);
      const usage = readMessageUsage(response);
      deps.budget.addUsage(usage.input, usage.output);
      // 本轮模型产出的正文段随步落库：回放靠它重建「正文 ↔ 工具」的交错时间线，
      // 否则刷新后只能退回「全文在上、工具在下」。只记 worker 的正文；
      // supervisor 的路由步另处记录，不带此载荷，不会混进时间线
      const text = extractText(response.content);
      await deps.audit.step({
        agentKey,
        kind: 'model',
        tokensIn: usage.input,
        tokensOut: usage.output,
        latencyMs: Date.now() - startedAt,
        ...(text.trim() ? { payload: { kind: 'answer-text' as const, text } } : {}),
      });
      return response;
    },
  });
}

/**
 * 按「工具往返」切分的助手正文分组。
 *
 * 流式 chunk 在多数兼容端点上不带稳定的 message id，所以分组边界不靠 id 而靠事件序列：
 * 遇到 ToolMessage 就封口。每段一个 messageId，前端据此把 token 归到同一条气泡。
 */
class AnswerGroups {
  private readonly collected: string[] = [];
  private pending = '';
  private readonly baseMessageId: string;
  private currentMessageId: string;

  constructor(runId: string, agentKey: string) {
    this.baseMessageId = `${runId}:${agentKey}`;
    this.currentMessageId = this.baseMessageId;
  }

  pushText(writer: GraphWriter, text: string): void {
    if (!text) {
      return;
    }
    this.pending += text;
    emitEvent(writer, { type: 'token', messageId: this.currentMessageId, text });
  }

  /** 封口当前段落，并把下一段开在新气泡上 */
  seal(): void {
    const text = this.pending.trim();
    this.pending = '';
    if (text) {
      this.collected.push(text);
    }
    this.currentMessageId = this.baseMessageId;
  }

  /** 往最后一段追加内容；没有段落时新开一段（预算触顶说明用得上） */
  appendNote(writer: GraphWriter, note: string): void {
    emitEvent(writer, { type: 'token', messageId: this.currentMessageId, text: note });
    if (this.collected.length > 0) {
      this.collected[this.collected.length - 1] += note;
    } else {
      this.collected.push(note.trim());
    }
  }

  parts(): string[] {
    const tail = this.pending.trim();
    if (tail) {
      this.collected.push(tail);
      this.pending = '';
    }
    return this.collected;
  }
}

/** `streamMode` 传数组时产出 `[mode, payload]`，messages 的 payload 又是 `[message, metadata]` */
function readStreamMessage(entry: unknown): BaseMessage | null {
  if (BaseMessage.isInstance(entry)) {
    return entry;
  }
  if (!Array.isArray(entry)) {
    return null;
  }
  if (entry.length === 2 && typeof entry[0] === 'string') {
    return entry[0] === 'messages' ? readStreamMessage(entry[1]) : null;
  }
  return BaseMessage.isInstance(entry[0]) ? entry[0] : null;
}

function extractText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part) => (typeof part === 'string' ? part : String((part as { text?: unknown })?.text ?? '')))
    .join('');
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
