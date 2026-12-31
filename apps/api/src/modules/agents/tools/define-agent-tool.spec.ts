import { NotFoundException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import type { JournalTodayDto, Viewer } from '@maple/shared';
import {
  createIdempotencyKey,
  createLangChainTool,
  defineAgentTool,
  toolNameForKey,
  type AgentToolDefinition,
} from './define-agent-tool.js';
import type { AgentProposalCandidate, AgentToolContext } from './tool-context.js';
import { buildAgentTools, buildProposalTools, findAgentTool, listAgentToolCatalog } from './registry.js';
import { ASSISTANT_DEFINITION } from '../registry/assistant/assistant.agent.js';
import { JOURNAL_KEEPER_DEFINITION } from '../registry/journal-keeper/journal-keeper.agent.js';
import { KNOWLEDGE_SEEKER_DEFINITION } from '../registry/knowledge-seeker/knowledge-seeker.agent.js';

const TODAY: JournalTodayDto = {
  today: '2026-12-12',
  entry: {
    id: 'entry-1',
    day: '2026-12-12',
    contentMd: '写完了智能体的工具层',
    checkedIn: true,
    updatedAt: '2026-12-12T10:00:00.000Z',
    todos: [{ id: 't1', text: '收尾', done: false, sortOrder: 0 }],
  },
  stats: { currentStreak: 3, longestStreak: 9, totalDays: 40, todosDoneToday: 1, todosOpenToday: 1 },
};

/**
 * 假服务面。
 *
 * 工具层只依赖 `AgentToolServices` 这一个结构化接口，所以单测里塞一份全量的假实现即可：
 * 新增工具方法时这里补一行，工具集就能继续被完整装配。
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

function makeContext(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  const user = { id: 'u1', username: 'maple' };
  const viewer: Viewer = { authenticated: true, user, canEdit: true };
  return {
    viewer,
    userId: 'u1',
    runId: 'r1',
    conversationId: 'c1',
    agentKey: 'assistant',
    services: fakeServices(),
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
  it('普通查询不读个人规划，只有每日记录管家明确请求时才提供', async () => {
    const ctx = makeContext();
    const planning = vi.fn().mockResolvedValue({ memories: ['早上优先写作'], goals: [] });
    ctx.services.journal.planning = planning;
    const tool = registered('journal.getToday');
    await invoke(tool, ctx, { includePlanning: true });
    ctx.agentKey = 'journal-keeper';
    await invoke(tool, ctx);
    expect(planning).not.toHaveBeenCalled();
    const { result } = await invoke(tool, ctx, { includePlanning: true });
    expect(planning).toHaveBeenCalledTimes(1);
    expect(result.data.planning.memories).toEqual(['早上优先写作']);
  });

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
  it('catalog 同时暴露只读工具与需确认的写工具', () => {
    const catalog = listAgentToolCatalog();
    expect(catalog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'journal.getToday', kind: 'read' }),
        expect.objectContaining({ key: 'journal.addTodos', kind: 'write' }),
      ]),
    );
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
    const names = buildAgentTools(makeContext()).map((item) => item.name);
    expect(names).toContain('journal_getToday');
    expect(names).not.toContain('journal_addTodos');
    expect(buildAgentTools(makeContext(), ['journal.getToday', gated.key]).map((i) => i.name)).toEqual([
      'journal_getToday',
    ]);
    expect(buildAgentTools(makeContext(), ['does.notExist'])).toHaveLength(0);
  });

  it('写工具只装配到提案通道，调用时登记候选而不执行', async () => {
    const ctx = makeContext();
    const collected: AgentProposalCandidate[] = [];
    const tools = buildProposalTools(ctx, undefined, (candidate) => collected.push(candidate));
    const names = tools.map((item) => item.name);
    expect(names).toContain('journal_addTodos');
    expect(names).not.toContain('journal_getToday');

    const addTodos = tools.find((item) => item.name === 'journal_addTodos')!;
    const message = await addTodos.invoke({
      type: 'tool_call',
      id: 'call_1',
      name: 'journal_addTodos',
      args: { day: '2026-12-12', items: [{ text: '写完日报' }] },
    });
    const result = JSON.parse(String((message as { content: unknown }).content));

    expect(result).toMatchObject({ ok: true, proposed: true });
    expect(collected).toHaveLength(1);
    expect(collected[0]).toMatchObject({
      toolKey: 'journal.addTodos',
      args: { day: '2026-12-12', items: [{ text: '写完日报' }] },
    });
    expect(collected[0].idempotencyKey).toHaveLength(64);
    // 关键：提案阶段绝不真正写入
    expect(ctx.services.journal.createTodos).not.toHaveBeenCalled();
  });

  it('addTodos 条目可带 done: true，摘要里标注已完成', async () => {
    const ctx = makeContext();
    const collected: AgentProposalCandidate[] = [];
    const tools = buildProposalTools(ctx, undefined, (candidate) => collected.push(candidate));
    const addTodos = tools.find((item) => item.name === 'journal_addTodos')!;
    const message = await addTodos.invoke({
      type: 'tool_call',
      id: 'call_done',
      name: 'journal_addTodos',
      args: {
        day: '2026-12-17',
        items: [{ text: '写周报', startTime: '23:00', endTime: '23:30', done: true }],
      },
    });
    const result = JSON.parse(String((message as { content: unknown }).content));

    expect(result).toMatchObject({ ok: true, proposed: true });
    expect(collected[0]).toMatchObject({
      toolKey: 'journal.addTodos',
      args: {
        day: '2026-12-17',
        items: [{ text: '写周报', startTime: '23:00', endTime: '23:30', done: true }],
      },
    });
    expect(collected[0]!.summary).toContain('（已完成）');
    expect(ctx.services.journal.createTodos).not.toHaveBeenCalled();
  });

  it('智能体声明的 toolKey 全部能在注册表里解析到', () => {
    // toolKey 写错不会报错，只会静默少装一个工具：模型看不到它，于是拿短摘录猜正文
    for (const agent of [ASSISTANT_DEFINITION, JOURNAL_KEEPER_DEFINITION, KNOWLEDGE_SEEKER_DEFINITION]) {
      for (const key of agent.toolKeys) {
        expect(findAgentTool(key), `${agent.key} 的 ${key} 未注册`).toBeDefined();
      }
    }
    const keeperTools = buildAgentTools(
      makeContext(),
      JOURNAL_KEEPER_DEFINITION.toolKeys,
    ).map((item) => item.name);
    expect(keeperTools).toContain('posts_search');
    expect(keeperTools).toContain('posts_read');
    expect(keeperTools).toContain('notes_listActivity');
  });

  it('posts.read 用更大的结果预算，长正文不会被截成半截 JSON', async () => {
    const ctx = makeContext();
    const long = '字'.repeat(6_000);
    ctx.services.posts.readContent = vi.fn().mockResolvedValue({
      id: 'p1',
      title: '测试文章',
      slug: 'test-post',
      spaceSlug: 'maple',
      status: 'published',
      visibility: 'public',
      updatedAt: '2026-12-12T10:00:00.000Z',
      publishedAt: null,
      summary: '',
      content: long,
      totalChars: 6_000,
      from: 0,
      nextFrom: null,
    });

    const { result } = await invoke(registered('posts.read'), ctx, { postId: 'p1' });

    // 默认 4000 预算下这里会变成 { ok: true, truncated: true, data: '…半截 JSON' }
    expect(result).toMatchObject({ ok: true });
    expect(result.data.content).toBe(long);
  });
});

describe('createIdempotencyKey：去重范围是单次 run', () => {
  const args = { day: '2026-12-12', items: [{ text: '写完日报' }] };

  it('同一用户 + 同一 run + 同一入参 → 同一个键，与字段顺序无关', () => {
    const a = createIdempotencyKey('u1', 'r1', 'journal.addTodos', args);
    const b = createIdempotencyKey('u1', 'r1', 'journal.addTodos', {
      items: [{ text: '写完日报' }],
      day: '2026-12-12',
    });
    expect(a).toBe(b);
  });

  it('拒绝后在新 run 里再次发起同一动作得到新键，不会命中终态旧提案', () => {
    const first = createIdempotencyKey('u1', 'r1', 'journal.addTodos', args);
    const again = createIdempotencyKey('u1', 'r2', 'journal.addTodos', args);
    expect(again).not.toBe(first);
  });
});

describe('工具展示载荷（引用卡）', () => {
  const HIT = {
    sourceType: 'journal',
    sourceId: 'e1',
    title: '2026-12-12 每日记录',
    url: '/journal/log',
    snippet: '写完了智能体的工具层',
    score: 0.87,
    day: '2026-12-12',
  };

  it('knowledge.search 命中时，事件与落库 step 带同一份引用载荷', async () => {
    const onStep = vi.fn();
    const ctx = makeContext({ onStep });
    ctx.services.knowledge.search = vi.fn().mockResolvedValue({
      query: '工具层',
      mode: 'semantic',
      degradedReason: null,
      items: [HIT],
    });

    const { events } = await invoke(registered('knowledge.search'), ctx, { q: '工具层' });
    const event = events[1] as { type: string; payload?: unknown };

    expect(event.type).toBe('tool.result');
    expect(event.payload).toEqual({
      kind: 'knowledge-citations',
      query: '工具层',
      mode: 'semantic',
      degradedReason: null,
      items: [HIT],
    });
    // 直播与回放同源：step 里的 payload 必须和事件里的一字不差
    expect(onStep.mock.calls[0][0]).toMatchObject({ payload: event.payload });
  });

  it('无命中不发载荷：没有出处的空卡组只会占地方', async () => {
    const onStep = vi.fn();
    const ctx = makeContext({ onStep });
    const { events } = await invoke(registered('knowledge.search'), ctx, { q: '没写过的事' });
    expect(events[1]).not.toHaveProperty('payload');
    expect(onStep.mock.calls[0][0]).toMatchObject({ payload: null });
  });

  it('同一来源的多个块命中只留最相关的一条，引用不重复刷屏', async () => {
    const ctx = makeContext();
    ctx.services.knowledge.search = vi.fn().mockResolvedValue({
      query: '工具层',
      mode: 'semantic',
      degradedReason: null,
      items: [
        HIT,
        { ...HIT, snippet: '同一篇文章的另一个块', score: 0.7 },
        { ...HIT, sourceType: 'note', sourceId: 'n1', title: '一张便笺', url: '/journal/notes', day: undefined },
      ],
    });

    const { events } = await invoke(registered('knowledge.search'), ctx, { q: '工具层' });
    const payload = (events[1] as { payload: { items: unknown[] } }).payload;

    expect(payload.items).toHaveLength(2);
    // 保留的是排序在前（最相关）的那一条，不是后来的块
    expect(payload.items[0]).toEqual(HIT);
  });

  it('不合契约的载荷被丢弃，不影响工具结果本身', async () => {
    const rogue = defineAgentTool({
      key: 'posts.search',
      title: 'x',
      description: 'x',
      kind: 'read',
      confirm: 'none',
      schema: z.object({}),
      run: async () => ({ fine: true }),
      resultPayload: () => ({ kind: 'not-in-contract', items: [] }),
    });
    const { result, events } = await invoke(rogue, makeContext());
    expect(result).toMatchObject({ ok: true });
    expect(events[1]).not.toHaveProperty('payload');
  });

  it('载荷生成抛异常也不能把主链路带崩', async () => {
    const broken = defineAgentTool({
      key: 'posts.search',
      title: 'x',
      description: 'x',
      kind: 'read',
      confirm: 'none',
      schema: z.object({}),
      run: async () => ({ fine: true }),
      resultPayload: () => {
        throw new Error('boom');
      },
    });
    const { result, events } = await invoke(broken, makeContext());
    expect(result).toMatchObject({ ok: true });
    expect(events[1]).not.toHaveProperty('payload');
  });
});
