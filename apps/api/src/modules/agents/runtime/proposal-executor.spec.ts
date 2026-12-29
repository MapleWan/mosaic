import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { AGENT_LIMITS, ErrorCode, type Viewer } from '@maple/shared';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';
import type { JournalService } from '../../journal/journal.service.js';
import type { NotesService } from '../../notes/notes.service.js';
import type { SeriesService } from '../../series/series.service.js';
import type { KnowledgeSearchService } from '../../knowledge/knowledge-search.service.js';
import type { PostsService } from '../../posts/posts.service.js';
import type { AgentToolContext } from '../tools/tool-context.js';
import { AgentContextFactory } from './agent-context.js';
import { ProposalExecutor } from './proposal-executor.js';

/**
 * Proposal 执行链回归。
 *
 * 一期没有写工具，`confirm: 'proposal'` 这条分支只能靠假注册表触发；但这恰恰是最需要在
 * 接第一个写工具**之前**就被锁住的行为：幂等、越权不可探测、过期、乐观锁、确认时刻复验。
 *
 * 用假 Prisma（内存表）+ 假工具注册表，不连库、不调模型。
 */

const OWNER: Viewer = { authenticated: true, canEdit: true, user: { id: 'user-owner', username: 'owner' } };
const OTHER: Viewer = { authenticated: true, canEdit: true, user: { id: 'user-other', username: 'other' } };
const ANON: Viewer = { authenticated: false, canEdit: false };

const PROPOSAL_TOOL_KEY = 'journal.appendDaily';

type FakeTool = {
  key: string;
  title: string;
  description: string;
  kind: 'read' | 'write';
  confirm: 'none' | 'proposal';
  schema: z.ZodType;
  run: (ctx: AgentToolContext, input: unknown) => Promise<unknown>;
};

type MockedRegistry = {
  __tools: { proposal: FakeTool; readOnly: FakeTool };
  __calls: Array<{ userId: string; agentKey: string; input: unknown }>;
  __state: { impl: (ctx: AgentToolContext, input: unknown) => Promise<unknown> };
};

// 真注册表是一期只含只读工具的常量数组，这里补一个需要确认的假工具才能走到执行分支。
// 注意：factory 会被提到模块顶部执行，内部不能引用下面的顶层常量。
vi.mock('../tools/registry.js', async () => {
  const { z: zod } = await import('zod');
  const schema = zod.object({
    day: zod.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    title: zod.string().min(1).max(60),
    // 给交互合并测试用的候选列表字段（真实工具里对应 journal.addTodos 的 items）
    items: zod.array(zod.object({ text: zod.string().min(1) })).min(1).max(50).optional(),
  });
  const calls: Array<{ userId: string; agentKey: string; input: unknown }> = [];
  const state = {
    impl: async (_ctx: AgentToolContext, input: unknown) => ({ ok: true, echoed: input }),
  };
  const proposal: FakeTool = {
    key: 'journal.appendDaily',
    title: '新增每日记录',
    description: '假写工具',
    kind: 'write',
    confirm: 'proposal',
    schema,
    run: async (ctx, input) => {
      calls.push({ userId: ctx.userId, agentKey: ctx.agentKey, input });
      return state.impl(ctx, input);
    },
  };
  const readOnly: FakeTool = {
    key: 'journal.getToday',
    title: '当天的每日记录',
    description: '假只读工具',
    kind: 'read',
    confirm: 'none',
    schema: zod.object({}),
    run: async () => ({ ok: true }),
  };
  const tools = new Map<string, FakeTool>([[proposal.key, proposal], [readOnly.key, readOnly]]);
  return {
    AGENT_TOOLS: [...tools.values()],
    findAgentTool: (keyOrName: string) =>
      tools.get(keyOrName) ?? tools.get(keyOrName.replace(/_/g, '.')),
    listAgentToolCatalog: () => [],
    buildAgentTools: () => [],
    buildProposalTools: () => [],
    __tools: { proposal, readOnly },
    __calls: calls,
    __state: state,
  };
});

let registry: MockedRegistry;

beforeAll(async () => {
  registry = (await import('../tools/registry.js')) as unknown as MockedRegistry;
});

interface FakeProposal {
  id: string;
  userId: string;
  runId: string | null;
  agentKey: string;
  toolKey: string;
  args: unknown;
  summary: string;
  interaction?: unknown;
  status: string;
  appliedResult: unknown;
  errorMessage: string | null;
  idempotencyKey: string;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  run: { conversationId: string | null } | null;
}

let seq = 0;

function makeRow(overrides: Partial<FakeProposal> = {}): FakeProposal {
  seq += 1;
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: `prop-${seq}`,
    userId: OWNER.user!.id,
    runId: 'run-1',
    agentKey: 'supervisor',
    toolKey: PROPOSAL_TOOL_KEY,
    args: { day: '2026-12-12', title: '写完检索那篇' },
    summary: '新增 2026-12-12 的每日记录',
    status: 'pending',
    appliedResult: null,
    errorMessage: null,
    idempotencyKey: `idem-${seq}`,
    expiresAt: new Date(Date.now() + AGENT_LIMITS.proposalTtlMs),
    createdAt: now,
    updatedAt: now,
    run: { conversationId: 'conv-1' },
    ...overrides,
  };
}

/** 只用到执行器覆盖到的那几个待确认条件 */
function matchesPending(row: FakeProposal, where: { userId: string; status: string; OR: unknown[] }): boolean {
  if (row.userId !== where.userId || row.status !== where.status) return false;
  const expires = where.OR as Array<{ expiresAt: null | { gt: Date } }>;
  return expires.some((clause) =>
    clause.expiresAt === null ? row.expiresAt === null : !!row.expiresAt && row.expiresAt > clause.expiresAt.gt!,
  );
}

function createHarness(seed: Array<Partial<FakeProposal>> = []) {
  const store: FakeProposal[] = seed.map((row) => makeRow(row));

  const agentProposal = {
    upsert: vi.fn(async (args: {
      where: { userId_idempotencyKey: { userId: string; idempotencyKey: string } };
      create: Record<string, unknown>;
      update: Record<string, unknown>;
      select: { id: true; expiresAt: true };
    }) => {
      const key = args.where.userId_idempotencyKey;
      const found =
        store.find((row) => row.userId === key.userId && row.idempotencyKey === key.idempotencyKey) ??
        (() => {
          const created = makeRow(args.create as Partial<FakeProposal>);
          store.push(created);
          return created;
        })();
      return { id: found.id, expiresAt: found.expiresAt };
    }),
    findFirst: vi.fn(async (args: { where: { id: string; userId: string } }) => {
      const found = store.find((row) => row.id === args.where.id && row.userId === args.where.userId);
      return found ? { ...found } : null;
    }),
    findMany: vi.fn(async (args: { where: Parameters<typeof matchesPending>[1] }) =>
      store.filter((row) => matchesPending(row, args.where)).map((row) => ({ ...row })),
    ),
    count: vi.fn(async (args: { where: Parameters<typeof matchesPending>[1] }) =>
      store.filter((row) => matchesPending(row, args.where)).length,
    ),
    update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = store.find((item) => item.id === args.where.id);
      if (!row) throw new Error('假 Prisma：更新目标不存在');
      Object.assign(row, args.data, { updatedAt: new Date(row.updatedAt.getTime() + 1000) });
      return { ...row };
    }),
    updateMany: vi.fn(async (args: { where: { id: string; status?: string }; data: Record<string, unknown> }) => {
      let count = 0;
      for (const row of store) {
        if (row.id !== args.where.id) continue;
        if (args.where.status && row.status !== args.where.status) continue;
        Object.assign(row, args.data);
        count += 1;
      }
      return { count };
    }),
  };

  const contexts = new AgentContextFactory(
    {} as unknown as JournalService,
    {} as unknown as PostsService,
    // 提案执行器只跑写工具，notes / series / knowledge 这几个只读方法在这里碰不到
    {} as unknown as NotesService,
    {} as unknown as SeriesService,
    {} as unknown as KnowledgeSearchService,
    {} as unknown as PrismaService,
  );
  const executor = new ProposalExecutor(
    { agentProposal } as unknown as PrismaService,
    contexts,
  );
  return {
    executor,
    agentProposal,
    store,
    row: (id: string) => store.find((item) => item.id === id),
  };
}

async function captureError<T extends Error>(fn: () => Promise<unknown>): Promise<T> {
  let caught: unknown;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  if (!caught) throw new Error('期望抛出异常，但调用成功返回');
  return caught as T;
}

const RECORD_INPUT = {
  agentKey: 'supervisor',
  toolKey: PROPOSAL_TOOL_KEY,
  args: { day: '2026-12-12', title: '写完检索那篇' },
  summary: '新增 2026-12-12 的每日记录',
  idempotencyKey: 'idem-fixed',
};

beforeEach(() => {
  registry.__calls.length = 0;
  registry.__state.impl = async (_ctx, input) => ({ ok: true, echoed: input });
});

describe('ProposalExecutor.record：只为需要确认的工具落提案', () => {
  it('未注册的工具不留痕，模型编不出一个提案来', async () => {
    const { executor, agentProposal, store } = createHarness();
    const result = await executor
      .boundFor({ userId: OWNER.user!.id, runId: 'run-1' })
      .record({ ...RECORD_INPUT, toolKey: 'journal.notARealTool' });
    expect(result).toBeNull();
    expect(agentProposal.upsert).not.toHaveBeenCalled();
    expect(store).toHaveLength(0);
  });

  it('只读工具走到这里也会被丢弃（它本就该直接执行）', async () => {
    const { executor, agentProposal } = createHarness();
    const result = await executor
      .boundFor({ userId: OWNER.user!.id, runId: 'run-1' })
      .record({ ...RECORD_INPUT, toolKey: 'journal.getToday' });
    expect(result).toBeNull();
    expect(agentProposal.upsert).not.toHaveBeenCalled();
  });

  it('合法提案带上归属与 TTL 落库，runId 来自 ctx 而不是入参', async () => {
    const { executor, store } = createHarness();
    const result = await executor.boundFor({ userId: OWNER.user!.id, runId: 'run-9' }).record(RECORD_INPUT);
    expect(result).not.toBeNull();
    const row = store.find((item) => item.id === result!.id)!;
    expect(row).toMatchObject({ userId: OWNER.user!.id, runId: 'run-9', status: 'pending', toolKey: PROPOSAL_TOOL_KEY });
    expect(row.expiresAt!.getTime() - Date.now()).toBeGreaterThan(AGENT_LIMITS.proposalTtlMs - 60_000);
  });

  it('同一幂等键重复记录只留一条待确认', async () => {
    const { executor, store } = createHarness();
    const recorder = executor.boundFor({ userId: OWNER.user!.id, runId: 'run-1' });
    const first = await recorder.record(RECORD_INPUT);
    const second = await recorder.record(RECORD_INPUT);
    expect(second!.id).toBe(first!.id);
    expect(store.filter((row) => row.status === 'pending')).toHaveLength(1);
  });

  it('幂等键按用户隔离，两个人的同名键不互相吞掉', async () => {
    const { executor, store } = createHarness();
    await executor.boundFor({ userId: OWNER.user!.id, runId: 'run-1' }).record(RECORD_INPUT);
    await executor.boundFor({ userId: OTHER.user!.id, runId: 'run-2' }).record(RECORD_INPUT);
    expect(store).toHaveLength(2);
    expect(new Set(store.map((row) => row.userId))).toEqual(new Set([OWNER.user!.id, OTHER.user!.id]));
  });
});

describe('ProposalExecutor：归属与状态机', () => {
  it('未登录直接 401，不会退化成「查所有提案」', async () => {
    const { executor, agentProposal } = createHarness([makeRow()]);
    await expect(executor.listPending(ANON)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(agentProposal.findMany).not.toHaveBeenCalled();
  });

  it('别人的提案一律 404，与「不存在」共用同一个说法', async () => {
    const otherRow = makeRow({ userId: OTHER.user!.id });
    const { executor, agentProposal } = createHarness([otherRow]);
    const notFound = await captureError<NotFoundException>(() => executor.reject(OWNER, otherRow.id));
    expect((notFound.getResponse() as { code: string }).code).toBe(ErrorCode.NOT_FOUND);
    // 查询条件本身就带 userId，所以越权与不存在在库里是同一次空命中
    expect(agentProposal.findFirst).toHaveBeenCalledWith({
      where: { id: otherRow.id, userId: OWNER.user!.id },
      include: { run: { select: { conversationId: true } } },
    });
    expect(agentProposal.update).not.toHaveBeenCalled();

    const missing = await captureError<NotFoundException>(() => executor.reject(OWNER, 'prop-never-existed'));
    expect(missing.getResponse()).toEqual(notFound.getResponse());
  });

  it('listPending / countPending 只回自己的未过期 pending', async () => {
    const mine = makeRow();
    const theirs = makeRow({ userId: OTHER.user!.id });
    const stale = makeRow({ expiresAt: new Date(Date.now() - 1000) });
    const neverExpires = makeRow({ expiresAt: null });
    const done = makeRow({ status: 'applied' });
    const { executor } = createHarness([mine, theirs, stale, neverExpires, done]);
    const pending = await executor.listPending(OWNER);
    expect(pending.map((item) => item.id).sort()).toEqual([neverExpires.id, mine.id].sort());
    expect(await executor.countPending(OWNER)).toBe(2);
    expect(pending.every((item) => item.conversationId === 'conv-1')).toBe(true);
  });

  it('拒绝会把备注写进 errorMessage，重复拒绝幂等返回终态', async () => {
    const row = makeRow();
    const { executor, agentProposal } = createHarness([row]);
    const rejected = await executor.reject(OWNER, row.id, '暂时不想动');
    expect(rejected).toMatchObject({ status: 'rejected', errorMessage: '暂时不想动' });
    expect(agentProposal.update).toHaveBeenCalledTimes(1);

    // 重复提交同一决定不报错：把终态原样返回，前端才能把「提交中」收尾成确定结果
    const again = await executor.reject(OWNER, row.id);
    expect(again).toMatchObject({ status: 'rejected', errorMessage: '暂时不想动' });
    expect(agentProposal.update).toHaveBeenCalledTimes(1);
  });

  it('已执行的提案不能再拒绝，语义冲突仍然 409', async () => {
    const row = makeRow({ status: 'applied' });
    const { executor } = createHarness([row]);
    const conflict = await captureError<ConflictException>(() => executor.reject(OWNER, row.id));
    expect(conflict).toBeInstanceOf(ConflictException);
    expect((conflict.getResponse() as { code: string }).code).toBe(ErrorCode.CONFLICT);
  });
});

describe('ProposalExecutor.approve：批准即执行', () => {
  it('用确认时刻的身份执行，而不是产生提案的那个 run', async () => {
    const row = makeRow({ runId: 'run-old' });
    const { executor } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id);
    expect(dto).toMatchObject({ status: 'applied', toolKey: PROPOSAL_TOOL_KEY });
    expect(registry.__calls).toHaveLength(1);
    expect(registry.__calls[0]).toMatchObject({ userId: OWNER.user!.id, agentKey: 'supervisor' });
  });

  it('执行结果写进 appliedResult，此前的错误信息被清掉', async () => {
    const row = makeRow({ errorMessage: '上一轮的失败' });
    const { executor, store } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id);
    expect(dto.appliedResult).toEqual({ ok: true, echoed: row.args });
    expect(store.find((item) => item.id === row.id)).toMatchObject({ status: 'applied', errorMessage: null });
  });

  it('入参用工具当前的 schema 复验，历史形状不对就不执行', async () => {
    const row = makeRow({ args: { day: '2026/12/12', title: '' } });
    const { executor, store } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id);
    expect(dto.status).toBe('failed');
    expect(registry.__calls).toHaveLength(0);
    expect(store.find((item) => item.id === row.id)!.errorMessage).not.toBeNull();
  });

  it('工具下线后老提案不会被执行，失败原因用可读文案', async () => {
    const row = makeRow({ toolKey: 'journal.retired' });
    const { executor, store } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id);
    expect(dto.status).toBe('failed');
    expect(store.find((item) => item.id === row.id)!.errorMessage).toContain('请重新发起对话');
    expect(registry.__calls).toHaveLength(0);
  });

  it('执行抛错转成 failed，不把内部异常透传给调用方', async () => {
    const row = makeRow();
    registry.__state.impl = async () => {
      throw new Error(`数据库连接串 postgres://user:pass@${'x'.repeat(600)} 内部堆栈`);
    };
    const { executor, store } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id);
    expect(dto.status).toBe('failed');
    const saved = store.find((item) => item.id === row.id)!;
    expect(saved.errorMessage).toHaveLength(501); // 500 字 + 省略号
    expect(dto.errorMessage).toContain('数据库连接串');
  });

  it('过期的提案先落 expired 再 409，绝不执行', async () => {
    const row = makeRow({ expiresAt: new Date(Date.now() - 1) });
    const { executor, store } = createHarness([row]);
    const error = await captureError<ConflictException>(() => executor.approve(OWNER, row.id));
    expect((error.getResponse() as { message: string }).message).toContain('已过期');
    expect(store.find((item) => item.id === row.id)!.status).toBe('expired');
    expect(registry.__calls).toHaveLength(0);
  });

  it('并发双确认：乐观锁让第二次命中 409，工具只跑一次', async () => {
    const row = makeRow();
    const { executor, agentProposal } = createHarness([row]);
    agentProposal.updateMany.mockImplementationOnce(async () => ({ count: 0 }));
    const error = await captureError<ConflictException>(() => executor.approve(OWNER, row.id));
    expect((error.getResponse() as { code: string }).code).toBe(ErrorCode.CONFLICT);
    expect(registry.__calls).toHaveLength(0);
  });

  it('非 pending 的提案不能再次批准', async () => {
    const row = makeRow({ status: 'rejected' });
    const { executor, agentProposal } = createHarness([row]);
    expect(await captureError<ConflictException>(() => executor.approve(OWNER, row.id))).toBeInstanceOf(
      ConflictException,
    );
    expect(agentProposal.updateMany).not.toHaveBeenCalled();
    expect(registry.__calls).toHaveLength(0);
  });

  it('越权批准别人的提案：404 而不是 403，不给探测他人 id 的旁路', async () => {
    const otherRow = makeRow({ userId: OTHER.user!.id });
    const { executor, row } = createHarness([otherRow]);
    const error = await captureError<NotFoundException>(() => executor.approve(OWNER, otherRow.id));
    expect(error).toBeInstanceOf(NotFoundException);
    expect(row(otherRow.id)).toMatchObject({ status: 'pending' });
    expect(registry.__calls).toHaveLength(0);
  });
});

describe('ProposalExecutor.approve：合并卡上的交互结果后再执行', () => {
  const singleInteraction = {
    type: 'single',
    key: 'title',
    label: '选一个标题',
    options: [
      { value: '甲方案', label: '甲方案' },
      { value: '乙方案', label: '乙方案' },
    ],
  } as const;

  it('single：选中值写进 args 后才执行，执行结果看到的是合并后的入参', async () => {
    const row = makeRow({ args: { day: '2026-12-12', title: '原标题' }, interaction: singleInteraction });
    const { executor } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id, { value: '乙方案' });
    expect(dto.status).toBe('applied');
    expect(registry.__calls[0]?.input).toMatchObject({ title: '乙方案' });
  });

  it('single：选项外的值 400 拒绝，提案留在 pending，不碰乐观锁也不执行', async () => {
    const row = makeRow({ interaction: singleInteraction });
    const { executor, agentProposal, row: find } = createHarness([row]);
    const error = await captureError<BadRequestException>(() =>
      executor.approve(OWNER, row.id, { value: '没这个选项' }),
    );
    expect((error.getResponse() as { code: string }).code).toBe(ErrorCode.VALIDATION_ERROR);
    expect(find(row.id)!.status).toBe('pending');
    expect(agentProposal.updateMany).not.toHaveBeenCalled();
    expect(registry.__calls).toHaveLength(0);
  });

  it('multiFilter：只保留勾选下标对应的条目，未勾选的不写入', async () => {
    const interaction = {
      type: 'multiFilter',
      key: 'items',
      label: '勾选要添加的条目',
      options: [
        { value: '0', label: 'a' },
        { value: '1', label: 'b' },
        { value: '2', label: 'c' },
      ],
    } as const;
    const row = makeRow({
      args: { day: '2026-12-12', title: 't', items: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] },
      interaction,
    });
    const { executor } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id, { selected: ['0', '2'] });
    expect(dto.status).toBe('applied');
    expect(registry.__calls[0]?.input).toMatchObject({ items: [{ text: 'a' }, { text: 'c' }] });
  });

  it('multiFilter：全不勾或伪造不存在的下标都被拒，不会新增候选', async () => {
    const interaction = {
      type: 'multiFilter',
      key: 'items',
      label: '勾选',
      options: [
        { value: '0', label: 'a' },
        { value: '1', label: 'b' },
      ],
    } as const;
    const args = { day: '2026-12-12', title: 't', items: [{ text: 'a' }, { text: 'b' }] };
    const row = makeRow({ args, interaction });
    const { executor, row: find } = createHarness([row]);
    await expect(executor.approve(OWNER, row.id, { selected: [] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(executor.approve(OWNER, row.id, { selected: ['9'] })).rejects.toBeInstanceOf(BadRequestException);
    expect(find(row.id)!.status).toBe('pending');
    expect(registry.__calls).toHaveLength(0);
  });

  it('有交互但没提交 resolution（前端全选时不发）：原样执行，不能报「至少勾选一条」', async () => {
    const interaction = {
      type: 'multiFilter',
      key: 'items',
      label: '勾选',
      options: [
        { value: '0', label: 'a' },
        { value: '1', label: 'b' },
      ],
    } as const;
    const args = { day: '2026-12-12', title: 't', items: [{ text: 'a' }, { text: 'b' }] };
    const row = makeRow({ args, interaction });
    const { executor } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id);
    expect(dto.status).toBe('applied');
    expect(registry.__calls[0]?.input).toEqual(args);
  });

  it('没有交互项的历史提案：resolution 一律忽略，批准即原样执行', async () => {
    const row = makeRow();
    const { executor } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id, { value: '不该生效', selected: ['0'] });
    expect(dto.status).toBe('applied');
    expect(registry.__calls[0]?.input).toEqual(row.args);
  });

  it('库里 interaction 形状坏了：按无交互退化，不阻断批准', async () => {
    const row = makeRow({ interaction: { type: 'nope', key: 'x' } });
    const { executor } = createHarness([row]);
    const dto = await executor.approve(OWNER, row.id);
    expect(dto.status).toBe('applied');
    expect(dto.interaction ?? null).toBeNull();
  });
});
