import { NotFoundException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import type { JournalTodayDto, Viewer } from '@maple/shared';
import {
  createLangChainTool,
  defineAgentTool,
  toolNameForKey,
  type AgentToolDefinition,
} from './define-agent-tool.js';
import type { AgentToolContext } from './tool-context.js';
import { buildAgentTools, findAgentTool, listAgentToolCatalog } from './registry.js';

const TODAY: JournalTodayDto = {
  today: '2026-12-12',
  entry: {
    day: '2026-12-12',
    contentMd: '写完了智能体的工具层',
    checkedIn: true,
    updatedAt: '2026-12-12T10:00:00.000Z',
    todos: [{ id: 't1', text: '收尾', done: false, sortOrder: 0 }],
  },
  stats: { currentStreak: 3, longestStreak: 9, totalDays: 40, todosDoneToday: 1, todosOpenToday: 1 },
};

function makeContext(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  const user = { id: 'u1', username: 'maple' };
  const viewer: Viewer = { authenticated: true, user, canEdit: true };
  return {
    viewer,
    userId: 'u1',
    runId: 'r1',
    conversationId: 'c1',
    agentKey: 'assistant',
    services: { journal: { getToday: vi.fn().mockResolvedValue(TODAY) } },
    signal: new AbortController().signal,
    ...overrides,
  };
}

function registered(key: string): AgentToolDefinition {
  const definition = findAgentTool(key);
  if (!definition) {
    throw new Error(`${key} 未注册`);
  }
  return definition;
}

/**
 * 以 ToolNode 的真实调用形态跑一次工具：入参是 tool_call，回参是 ToolMessage。
 * 断言一律看 `content`——那才是模型实际读到的字符串。
 */
async function invoke(definition: AgentToolDefinition, ctx: AgentToolContext, args = {}) {
  const events: unknown[] = [];
  const created = createLangChainTool(definition, ctx);
  const message = await created.invoke(
    { type: 'tool_call', id: 'call_1', name: toolNameForKey(definition.key), args },
    // writer / toolCallId 由 LangGraph 在运行期塞进 config，类型上不在这份 config 上
    { writer: (chunk: unknown) => events.push(chunk), toolCallId: 'call_1' } as unknown as
      Parameters<typeof created.invoke>[1],
  );
  return { result: JSON.parse(String((message as { content: unknown }).content)), events };
}

describe('defineAgentTool', () => {
  it('拒绝不符合契约的 key', () => {
    expect(() =>
      defineAgentTool({
        key: 'getToday',
        title: 'x',
        description: 'x',
        kind: 'read',
        confirm: 'none',
        schema: z.object({}),
        run: async () => null,
      }),
    ).toThrow();
  });

  it('模型侧名字把命名空间的点号换成下划线', () => {
    expect(toolNameForKey('journal.getToday')).toBe('journal_getToday');
  });
});

describe('createLangChainTool', () => {
  it('入参 schema 里不含任何归属字段', () => {
    const json = z.toJSONSchema(registered('journal.getToday').schema) as {
      properties?: Record<string, unknown>;
    };
    expect(Object.keys(json.properties ?? {}).filter((key) => /user|owner/i.test(key))).toEqual([]);
  });

  it('成功时返回 { ok:true, data }，viewer 由 ctx 注入而非入参', async () => {
    const ctx = makeContext();
    const { result, events } = await invoke(registered('journal.getToday'), ctx);

    expect(result).toMatchObject({ ok: true });
    expect(ctx.services.journal.getToday).toHaveBeenCalledWith(ctx.viewer);

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      type: 'tool.call',
      callId: 'call_1',
      toolKey: 'journal.getToday',
      agentKey: 'assistant',
    });
    expect(events[1]).toMatchObject({ type: 'tool.result', ok: true, toolKey: 'journal.getToday' });
    expect((events[1] as { latencyMs: number }).latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('限流一类的失败标成可重试', async () => {
    const ctx = makeContext();
    ctx.services.journal.getToday = vi.fn().mockRejectedValue(new ThrottlerException());
    const { result } = await invoke(registered('journal.getToday'), ctx);
    expect(result).toMatchObject({ ok: false, retryable: true });
  });

  it('落库的 step 与 tool.result 事件同口径，否则刷新后轨迹会变样', async () => {
    const onStep = vi.fn();
    const ctx = makeContext({ onStep });
    const { events } = await invoke(registered('journal.getToday'), ctx);

    expect(onStep).toHaveBeenCalledTimes(1);
    const step = onStep.mock.calls[0][0] as { toolKey: string; ok: boolean; result: string; latencyMs: number };
    expect(step.toolKey).toBe('journal.getToday');
    expect(step.ok).toBe(true);
    expect(step.result).toBe((events[1] as { resultPreview: string }).resultPreview);
    expect(step.latencyMs).toBe((events[1] as { latencyMs: number }).latencyMs);
  });

  it('失败也留下一格 step，而不是只发一个事件', async () => {
    const onStep = vi.fn();
    const ctx = makeContext({ onStep });
    ctx.services.journal.getToday = vi.fn().mockRejectedValue(new NotFoundException());
    await invoke(registered('journal.getToday'), ctx);

    expect(onStep).toHaveBeenCalledWith(
      expect.objectContaining({
        toolKey: 'journal.getToday',
        ok: false,
        result: '没有找到对应记录',
      }),
    );
  });

  it('领域层 404 转成结构化失败，不把异常抛给模型', async () => {
    const ctx = makeContext();
    ctx.services.journal.getToday = vi.fn().mockRejectedValue(new NotFoundException());
    const { result, events } = await invoke(registered('journal.getToday'), ctx);

    expect(result).toEqual({ ok: false, error: '没有找到对应记录', retryable: false });
    expect(events[1]).toMatchObject({ type: 'tool.result', ok: false, resultPreview: '' });
  });

  it('未预期的异常只回一句通用文案', async () => {
    const ctx = makeContext();
    ctx.services.journal.getToday = vi.fn().mockRejectedValue(new Error('prisma: connection reset'));
    const { result } = await invoke(registered('journal.getToday'), ctx);
    expect(result).toMatchObject({ ok: false, error: '工具暂时不可用', retryable: true });
    expect(JSON.stringify(result)).not.toContain('prisma');
  });

  it('run 已取消时不再触达领域服务', async () => {
    const controller = new AbortController();
    controller.abort();
    const ctx = makeContext({ signal: controller.signal });
    const { result } = await invoke(registered('journal.getToday'), ctx);
    expect(result).toMatchObject({ ok: false, error: '本次运行已被取消' });
    expect(ctx.services.journal.getToday).not.toHaveBeenCalled();
  });

  it('超长结果被截断并标出 truncated', async () => {
    const ctx = makeContext();
    ctx.services.journal.getToday = vi.fn().mockResolvedValue({
      ...TODAY,
      entry: { ...TODAY.entry!, contentMd: 'a'.repeat(9_000) },
    });
    const { result } = await invoke(registered('journal.getToday'), ctx);
    expect(result).toMatchObject({ ok: true, truncated: true });
  });

  it('viewer 与 userId 不一致时拒绝执行', async () => {
    const ctx = makeContext({ userId: 'someone-else' });
    const { result } = await invoke(registered('journal.getToday'), ctx);
    expect(result).toMatchObject({ ok: false });
    expect(ctx.services.journal.getToday).not.toHaveBeenCalled();
  });

  it('没有 writer 时也照常返回结果（非流式调用 / 单测场景）', async () => {
    const created = createLangChainTool(registered('journal.getToday'), makeContext());
    const message = await created.invoke({
      type: 'tool_call',
      id: 'call_9',
      name: 'journal_getToday',
      args: {},
    });
    expect(JSON.parse(String((message as { content: unknown }).content))).toMatchObject({ ok: true });
  });
});

describe('工具注册表', () => {
  it('catalog 暴露只读工具', () => {
    expect(listAgentToolCatalog()).toEqual([
      expect.objectContaining({ key: 'journal.getToday', kind: 'read' }),
    ]);
  });

  it('只装配 confirm=none 的工具，allowedKeys 只能收窄不能放宽', () => {
    const gated = defineAgentTool({
      key: 'journal.saveDay',
      title: '写入当天记录',
      description: 'x',
      kind: 'write',
      confirm: 'proposal',
      schema: z.object({ contentMd: z.string() }),
      run: async () => null,
    });
    expect(gated.confirm).toBe('proposal');
    // 注册表里的工具名字即模型可见集合；需要确认的写工具永远进不来
    expect(buildAgentTools(makeContext()).map((item) => item.name)).toEqual(['journal_getToday']);
    expect(buildAgentTools(makeContext(), ['journal.getToday', gated.key]).map((i) => i.name)).toEqual([
      'journal_getToday',
    ]);
    expect(buildAgentTools(makeContext(), ['does.notExist'])).toHaveLength(0);
  });
});
