import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatGeneration, ChatResult } from '@langchain/core/outputs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatOpenAI } from '@langchain/openai';
import type { JournalTodayDto, Viewer } from '@maple/shared';
import { buildSupervisorGraph } from './supervisor.graph.js';
import { RunBudget } from '../runtime/budget.js';
import type { RunAuditRecorder, RunStepInput } from '../runtime/audit.service.js';
import type { AgentToolContext } from '../tools/tool-context.js';
import type { ProposalRecorder, SupervisorRunDeps } from './deps.js';
import type { SupervisorStateType } from './supervisor.state.js';

/**
 * 编排图的骨架测试。
 *
 * 用假模型跑通整张图，重点盯四件在真实模型上看不出来的事：
 * - 显式点名时走 fast-path，路由模型一次都不该被调用；
 * - 路由到子智能体时，落点是注册表里的那一个，而不是主智能体；
 * - 工具事件靠 AsyncLocalStorage 冒泡，worker 不能重复转发；
 * - 写工具只登记候选：领域服务绝不能被调用，提案必须走 propose 节点落库。
 */

const TODAY: JournalTodayDto = {
  today: '2026-12-12',
  entry: {
    id: 'entry-1',
    day: '2026-12-12',
    contentMd: '把编排图跑通了',
    checkedIn: true,
    updatedAt: '2026-12-12T10:00:00.000Z',
    todos: [],
  },
  stats: { currentStreak: 4, longestStreak: 9, totalDays: 41, todosDoneToday: 0, todosOpenToday: 0 },
};

type ScriptedTurn = {
  text?: string;
  toolCalls?: { id: string; name: string; args: Record<string, unknown> }[];
  usage?: { input: number; output: number };
};

/** 只实现 createAgent 用到的能力：_generate + bindTools（ChatOpenAI 自带，假模型得自己补） */
class ScriptedModel extends BaseChatModel {
  calls = 0;
  /** supervisor 路由时返回的结论；没设就走 direct */
  route?: { next: string; instruction?: string; reason?: string };
  /**
   * 端点把路由参数写成裸字符串（实测 MiniMax 就是这样）：
   * arguments 是 `"journal-keeper"` 而不是 `{"next":"journal-keeper"}`。
   */
  routeAsBareString = false;
  /**
   * 端点把 tool_call 参数写成非法 JSON 时，LangChain 会在 invoke 内部就抛错。
   * 置 true 模拟这一情形：路由调用直接抛，逼迫节点走纯文本兜底。
   */
  routeThrows = false;
  /** 路由只发生一次；它不消耗 turns 序列（那串是给 worker 的） */
  private routeDone = false;

  constructor(private readonly turns: ScriptedTurn[]) {
    super({});
  }

  _llmType(): string {
    return 'scripted';
  }

  bindTools(): this {
    return this;
  }

  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    void messages;
    // 路由这一次调用：返回「调用了路由工具」的消息，参数形态由 routeAsBareString 决定
    if (this.route && !this.routeDone) {
      this.routeDone = true;
      if (this.routeThrows) {
        // 与真实故障同形：Failed to parse. Text: "journal-keeper"
        throw new Error('Failed to parse. Text: "journal-keeper". Error: SyntaxError: Unexpected token');
      }
      const args = this.routeAsBareString
        ? (this.route.next as unknown as Record<string, unknown>)
        : { next: this.route.next, instruction: this.route.instruction, reason: this.route.reason };
      return {
        generations: [
          {
            text: '',
            message: new AIMessage({
              content: '',
              tool_calls: [{ id: 'route_1', name: 'select_agent', args, type: 'tool_call' as const }],
            }),
          },
        ],
      };
    }
    const turn = this.turns[this.calls] ?? { text: '' };
    this.calls += 1;
    const generation: ChatGeneration = {
      text: turn.text ?? '',
      message: new AIMessage({
        content: turn.text ?? '',
        tool_calls: (turn.toolCalls ?? []).map((call) => ({ ...call, type: 'tool_call' as const })),
        usage_metadata: turn.usage
          ? {
              input_tokens: turn.usage.input,
              output_tokens: turn.usage.output,
              total_tokens: turn.usage.input + turn.usage.output,
            }
          : undefined,
      }),
    };
    // ChatResult.generations 是一维的（LLMResult 才是二维），套错了会在基类里报 undefined.id
    return { generations: [generation] };
  }
}

/**
 * 假服务面。
 *
 * 工具层只依赖 `AgentToolServices` 这一个结构化接口，新增方法时这里补一行即可。
 */
function fakeServices() {
  return {
    journal: {
      getToday: vi.fn().mockResolvedValue(TODAY),
      getDay: vi.fn().mockResolvedValue({ day: '2026-12-12', entry: TODAY.entry }),
      getTimeline: vi.fn().mockResolvedValue({ items: [], page: 1, pageSize: 7, total: 0, totalPages: 0 }),
      listTodoTemplates: vi.fn().mockResolvedValue([]),
      createTodos: vi.fn().mockResolvedValue({ entry: TODAY.entry!, added: 1, skipped: 0 }),
      saveDay: vi.fn().mockResolvedValue(TODAY.entry!),
      updateTodo: vi.fn().mockResolvedValue(TODAY.entry!.todos[0]),
      getTodo: vi.fn().mockResolvedValue(TODAY.entry!.todos[0]),
      deleteTodo: vi.fn().mockResolvedValue(undefined),
      checkin: vi.fn().mockResolvedValue({ entry: TODAY.entry!, streak: 4 }),
      applyTodoTemplate: vi.fn().mockResolvedValue({ entry: TODAY.entry!, added: 0, skipped: 0 }),
    },
    posts: {
      listActivity: vi.fn().mockResolvedValue({ day: '2026-12-12', items: [] }),
      readContent: vi.fn().mockResolvedValue({
        id: 'p1',
        title: '测试文章',
        slug: 'test-post',
        spaceSlug: 'maple',
        status: 'published',
        visibility: 'public',
        updatedAt: '2026-12-12T10:00:00.000Z',
        publishedAt: '2026-12-12T10:00:00.000Z',
        summary: '',
        content: '# 开头',
        totalChars: 4,
        from: 0,
        nextFrom: null,
      }),
      search: vi.fn().mockResolvedValue({ query: '测试', total: 1, items: [] }),
      list: vi.fn().mockResolvedValue({ spaceSlug: 'maple', tag: null, total: 0, items: [] }),
    },
    notes: {
      listActivity: vi.fn().mockResolvedValue({ day: '2026-12-12', items: [] }),
      read: vi.fn().mockResolvedValue({ id: 'n1', content: '便笺全文', createdAt: '2026-12-12T10:00:00.000Z', updatedAt: '2026-12-12T10:00:00.000Z' }),
    },
    series: {
      read: vi.fn().mockResolvedValue({ name: '测试系列', slug: 'test-series', description: '', spaceSlug: 'maple', total: 0, items: [] }),
    },
    knowledge: {
      search: vi.fn().mockResolvedValue({ query: '测试', mode: 'keyword', degradedReason: null, items: [] }),
    },
  };
}

function makeContext(signal: AbortSignal = new AbortController().signal): AgentToolContext {
  const user = { id: 'u1', username: 'maple' };
  const viewer: Viewer = { authenticated: true, user, canEdit: true };
  return {
    viewer,
    userId: 'u1',
    runId: 'r1',
    conversationId: 'c1',
    agentKey: 'assistant',
    services: fakeServices(),
    signal,
  };
}

function makeRecorder(steps: RunStepInput[]): RunAuditRecorder {
  return {
    step: async (input: RunStepInput) => void steps.push(input),
    finish: async () => undefined,
  } as unknown as RunAuditRecorder;
}

/** 单次跑图：values 模式顺手拿到终态，避免为了断言再 invoke 一次把假模型的脚本消耗掉 */
async function runGraph(deps: SupervisorRunDeps) {
  const graph = buildSupervisorGraph(deps);
  const custom: Record<string, unknown>[] = [];
  let final: SupervisorStateType | null = null;
  const streamed = await graph.stream({}, { streamMode: ['values', 'custom'] });
  for await (const entry of streamed) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') {
      continue;
    }
    if (entry[0] === 'custom') {
      custom.push(entry[1] as Record<string, unknown>);
    } else if (entry[0] === 'values') {
      final = entry[1] as SupervisorStateType;
    }
  }
  if (!final) {
    throw new Error('图没有产出终态');
  }
  return { custom, final };
}

function makeBudget(maxSteps = 6) {
  return new RunBudget({
    maxSteps,
    tokenBudget: 100_000,
    wallClockMs: 60_000,
    dailyTokenLimit: 1_000_000,
  });
}

describe('supervisor 编排图', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('显式点名主智能体时走 fast-path，不产生路由模型调用', async () => {
    const steps: RunStepInput[] = [];
    const model = new ScriptedModel([{ text: '你今天连续打卡 4 天。', usage: { input: 120, output: 30 } }]);
    const deps: SupervisorRunDeps = {
      ctx: makeContext(),
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '我今天记了什么',
      requestedAgentKey: 'assistant',
    };

    const { custom, final } = await runGraph(deps);

    expect(model.calls).toBe(1);
    expect(final.plan).toEqual({ next: 'direct', reason: 'requested-direct' });
    expect(final.activeAgent).toBe('assistant');
    expect(final.answer).toBe('你今天连续打卡 4 天。');
    expect(final.stopReason).toBe('completed');
    expect(custom.filter((event) => event.type === 'token')).toHaveLength(1);
    expect(steps.map((step) => step.kind)).toEqual(['handoff', 'model']);
  });

  it('没有点名时交给 supervisor 判断，落点是注册表里的子智能体', async () => {
    const steps: RunStepInput[] = [];
    const model = new ScriptedModel([{ text: '今天记了两件事。' }]);
    model.route = { next: 'journal-keeper', reason: '与每日记录相关' };
    const deps: SupervisorRunDeps = {
      ctx: makeContext(),
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '今天都记了什么',
    };

    const { final } = await runGraph(deps);

    expect(final.plan).toMatchObject({ next: 'journal-keeper' });
    expect(final.activeAgent).toBe('journal-keeper');
    expect(final.answer).toBe('今天记了两件事。');
  });

  it('端点把路由参数写成裸字符串时，仍然能路由到子智能体', async () => {
    const steps: RunStepInput[] = [];
    const model = new ScriptedModel([{ text: '已经生成一条待确认提案。' }]);
    // 实测 MiniMax 的 arguments 是 `"journal-keeper"`，不是 `{"next":"journal-keeper"}`
    model.route = { next: 'journal-keeper' };
    model.routeAsBareString = true;
    const deps: SupervisorRunDeps = {
      ctx: makeContext(),
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '帮我新建一下待办',
    };

    const { final } = await runGraph(deps);

    expect(final.plan).toMatchObject({ next: 'journal-keeper' });
    expect(final.activeAgent).toBe('journal-keeper');
  });

  it('路由调用整体抛错时，改走纯文本兜底，仍然能路由到子智能体', async () => {
    const steps: RunStepInput[] = [];
    // 第一次（带工具）直接抛：与端点返回非法 JSON 参数时同形
    // 第二次（不带工具）只吐一个候选名
    const model = new ScriptedModel([{ text: 'journal-keeper' }, { text: '已经生成一条待确认提案。' }]);
    model.route = { next: 'journal-keeper' };
    model.routeThrows = true;
    const deps: SupervisorRunDeps = {
      ctx: makeContext(),
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '帮我新建一下待办',
    };

    const { final } = await runGraph(deps);

    expect(final.plan).toMatchObject({ next: 'journal-keeper' });
    expect(final.activeAgent).toBe('journal-keeper');
    // 兜底成功就不算判断失败
    expect(steps.find((step) => step.agentKey === 'supervisor')?.ok).toBe(true);
  });

  it('路由与纯文本兜底都失败时，降级 direct 并把失败记进审计', async () => {
    const steps: RunStepInput[] = [];
    const model = new ScriptedModel([{ text: '我不确定' }, { text: '我也拿不准' }]);
    model.route = { next: 'journal-keeper' };
    model.routeThrows = true;
    const deps: SupervisorRunDeps = {
      ctx: makeContext(),
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '帮我新建一下待办',
    };

    const { final } = await runGraph(deps);

    expect(final.plan).toMatchObject({ next: 'direct' });
    expect(steps.find((step) => step.agentKey === 'supervisor')?.ok).toBe(false);
  });

  it('工具事件由内层冒泡到外层 custom 流，外层不重复转发', async () => {
    const steps: RunStepInput[] = [];
    const model = new ScriptedModel([
      { toolCalls: [{ id: 'call_1', name: 'journal_getToday', args: {} }] },
      { text: '今天的记录只有一句。' },
    ]);
    const ctx = makeContext();
    const deps: SupervisorRunDeps = {
      ctx,
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '今天有什么',
      requestedAgentKey: 'assistant',
    };

    const { custom, final } = await runGraph(deps);

    const types = custom.map((event) => event.type);
    expect(types).toContain('agent.started');
    expect(types.filter((type) => type === 'tool.call')).toHaveLength(1);
    expect(types.filter((type) => type === 'tool.result')).toHaveLength(1);
    expect(ctx.services.journal.getToday).toHaveBeenCalledTimes(1);

    // 工具往返留在内层，外层历史只有用户消息与正文
    const roles = (final.messages ?? []).map((message) => message.getType());
    expect(roles).toEqual(['human', 'ai']);
    expect(final.answer).toBe('今天的记录只有一句。');
  });

  it('模型步按调用顺序落正文段载荷，回放能重建交错时间线', async () => {
    const steps: RunStepInput[] = [];
    const model = new ScriptedModel([
      { text: '先查一下。', toolCalls: [{ id: 'call_1', name: 'journal_getToday', args: {} }] },
      { text: '查到了，只有一句。' },
    ]);
    model.route = { next: 'journal-keeper', reason: '与每日记录相关' };
    // 工具步由 ctx.onStep 写（真实链路由 agent-runner 绑到审计），假 ctx 得自己补上
    const ctx = makeContext();
    ctx.onStep = (step) => {
      steps.push({
        agentKey: ctx.agentKey,
        kind: 'tool',
        toolKey: step.toolKey,
        args: step.args,
        result: step.result,
        payload: step.payload ?? null,
        ok: step.ok,
        latencyMs: step.latencyMs,
      });
    };
    const deps: SupervisorRunDeps = {
      ctx,
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '今天都记了什么',
    };

    await runGraph(deps);

    // 路由步不带正文载荷：它的产出是路由结论，不是给用户看的回答
    expect(steps.find((step) => step.agentKey === 'supervisor')?.payload).toBeUndefined();
    // worker 的两次模型调用各落一段正文，中间夹着工具步 —— 交错顺序由此重建
    const workerSteps = steps.filter((step) => step.agentKey === 'journal-keeper');
    expect(workerSteps.map((step) => step.kind)).toEqual(['handoff', 'model', 'tool', 'model']);
    expect(workerSteps[1].payload).toEqual({ kind: 'answer-text', text: '先查一下。' });
    expect(workerSteps[3].payload).toEqual({ kind: 'answer-text', text: '查到了，只有一句。' });
  });

  it('模型调用只发工具调用没有正文时，不落文本载荷', async () => {
    const steps: RunStepInput[] = [];
    const model = new ScriptedModel([
      { toolCalls: [{ id: 'call_1', name: 'journal_getToday', args: {} }] },
      { text: '今天的记录只有一句。' },
    ]);
    const deps: SupervisorRunDeps = {
      ctx: makeContext(),
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '今天有什么',
      requestedAgentKey: 'assistant',
    };

    await runGraph(deps);

    const modelSteps = steps.filter((step) => step.kind === 'model');
    expect(modelSteps[0].payload).toBeUndefined();
    expect(modelSteps[1].payload).toEqual({ kind: 'answer-text', text: '今天的记录只有一句。' });
  });

  it('步数触顶时补一句面向用户的截断说明，而不是抛错', async () => {
    const steps: RunStepInput[] = [];
    // 预算 = 2 次模型调用：第一次调工具、第二次还在要求调用，第三次被闸门挡住
    const model = new ScriptedModel([
      { text: '先查一下。', toolCalls: [{ id: 'call_1', name: 'journal_getToday', args: {} }] },
      { text: '再查一次。', toolCalls: [{ id: 'call_2', name: 'journal_getToday', args: {} }] },
      { text: '你不该看到我。' },
    ]);
    const deps: SupervisorRunDeps = {
      ctx: makeContext(),
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(2),
      audit: makeRecorder(steps),
      message: '继续',
      requestedAgentKey: 'assistant',
    };

    const { custom, final } = await runGraph(deps);

    expect(model.calls).toBe(2);
    expect(final.budget?.stopReason).toBe('steps');
    expect(final.stopReason).toBe('steps');
    const tokens = custom.filter((event) => event.type === 'token').map((event) => String(event.text));
    expect(tokens.join('')).not.toContain('你不该看到我');
    expect(tokens.join('')).toContain('步骤数用完了');
    expect(final.answer).toContain('步骤数用完了');
  });

  it('写工具只登记候选：领域服务不被调用，提案交给 propose 节点落库', async () => {
    const steps: RunStepInput[] = [];
    const recorded: Array<{ toolKey: string; args: unknown; summary: string }> = [];
    const proposals: ProposalRecorder = {
      record: async (input) => {
        recorded.push({ toolKey: input.toolKey, args: input.args, summary: input.summary });
        return { id: 'prop-1', expiresAt: new Date(Date.now() + 60_000) };
      },
    };
    const model = new ScriptedModel([
      {
        toolCalls: [
          {
            id: 'call_1',
            name: 'journal_addTodos',
            args: { day: '2026-12-12', items: [{ text: '写完日报' }] },
          },
        ],
      },
      { text: '已经生成一条待确认提案，请在卡片上确认。' },
    ]);
    const ctx = makeContext();
    const deps: SupervisorRunDeps = {
      ctx,
      model: model as unknown as ChatOpenAI,
      budget: makeBudget(),
      audit: makeRecorder(steps),
      message: '帮我加个待办：写完日报',
      requestedAgentKey: 'journal-keeper',
      proposals,
    };

    const { custom, final } = await runGraph(deps);

    // 关键红线：提案阶段绝不写库
    expect(ctx.services.journal.createTodos).not.toHaveBeenCalled();

    expect(recorded).toHaveLength(1);
    expect(recorded[0].toolKey).toBe('journal.addTodos');
    expect(recorded[0].args).toMatchObject({ day: '2026-12-12' });

    const created = custom.filter((event) => event.type === 'proposal.created');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ toolKey: 'journal.addTodos' });

    // 落库后这一格必须清空，否则下一轮 resume 会重复提案
    expect(final.pendingProposals).toEqual([]);
  });
});
