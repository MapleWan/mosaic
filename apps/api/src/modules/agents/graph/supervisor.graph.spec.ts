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
import type { SupervisorRunDeps } from './deps.js';
import type { SupervisorStateType } from './supervisor.state.js';

/**
 * 编排图的骨架测试。
 *
 * 用假模型跑通整张图，重点盯三件在真实模型上看不出来的事：
 * - 一期恒走 fast-path，路由模型一次都不该被调用；
 * - 工具事件靠 AsyncLocalStorage 冒泡，worker 不能重复转发；
 * - 写回外层 state 的只有纯正文，工具往返不进 checkpoint。
 */

const TODAY: JournalTodayDto = {
  today: '2026-12-12',
  entry: {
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

function makeContext(signal: AbortSignal = new AbortController().signal): AgentToolContext {
  const user = { id: 'u1', username: 'maple' };
  const viewer: Viewer = { authenticated: true, user, canEdit: true };
  return {
    viewer,
    userId: 'u1',
    runId: 'r1',
    conversationId: 'c1',
    agentKey: 'assistant',
    services: { journal: { getToday: vi.fn().mockResolvedValue(TODAY) } },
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

describe('supervisor 编排图', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('一期恒走 direct，不产生路由模型调用', async () => {
    const steps: RunStepInput[] = [];
    const model = new ScriptedModel([{ text: '你今天连续打卡 4 天。', usage: { input: 120, output: 30 } }]);
    const deps: SupervisorRunDeps = {
      ctx: makeContext(),
      model: model as unknown as ChatOpenAI,
      budget: new RunBudget({ maxSteps: 6, tokenBudget: 100_000, wallClockMs: 60_000, dailyTokenLimit: 1_000_000 }),
      audit: makeRecorder(steps),
      message: '我今天记了什么',
    };

    const { custom, final } = await runGraph(deps);

    expect(model.calls).toBe(1);
    expect(final.plan).toEqual({ next: 'direct', reason: 'no-routable-agents' });
    expect(final.activeAgent).toBe('assistant');
    expect(final.answer).toBe('你今天连续打卡 4 天。');
    expect(final.stopReason).toBe('completed');
    expect(custom.filter((event) => event.type === 'token')).toHaveLength(1);
    expect(steps.map((step) => step.kind)).toEqual(['handoff', 'model']);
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
      budget: new RunBudget({ maxSteps: 6, tokenBudget: 100_000, wallClockMs: 60_000, dailyTokenLimit: 1_000_000 }),
      audit: makeRecorder(steps),
      message: '今天有什么',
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
      budget: new RunBudget({ maxSteps: 2, tokenBudget: 100_000, wallClockMs: 60_000, dailyTokenLimit: 1_000_000 }),
      audit: makeRecorder(steps),
      message: '继续',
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
});
