import { HttpException, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { tool, type ToolRuntime } from '@langchain/core/tools';
import { ProposalInteractionSchema, ToolKeySchema, ToolResultPayloadSchema, type ProposalInteraction, type ToolKey, type ToolResultPayload } from '@maple/shared';
import { z } from 'zod';
import type { AgentProposalCandidate, AgentToolContext } from './tool-context.js';
import { assertToolContext } from './tool-context.js';
import { previewText } from '../runtime/preview.js';

/**
 * 工具定义与 LangChain 工具的适配层。
 *
 * 一个工具在这里同时是两样东西：
 * - 给模型看的 LangChain `tool()`（name / description / zod schema）；
 * - 给服务端用的元数据（kind / confirm），`registry.ts` 靠它决定「能直接调用」还是「必须先提案」，
 *   `proposal-executor.ts` 靠它用同一份 zod schema 复验用户确认过的入参。
 *
 * 两条约束是硬性的：
 * - 入参 schema 里永远不出现 userId / ownerId —— 归属一律来自 ctx.viewer，模型无权指定；
 * - 工具不抛异常。抛出去会变成 ToolMessage(status:'error') 里的上游堆栈摘要，既污染审计
 *   又让模型学到内部细节；统一返回 `{ ok:false, error, retryable }` 让它自己决定换路径。
 */

const logger = new Logger('AgentTools');

/** 回给模型的正文上限：比审计预览宽松，但仍要给 token 预算留出余地 */
const RESULT_CHAR_BUDGET = 4_000;

export type AgentToolKind = 'read' | 'write';

/** 执行前是否需要用户确认：本期没有写工具，'proposal' 只会出现在后续扩展 */
export type AgentToolConfirm = 'none' | 'proposal';

export type AgentToolDefinition<TInput extends z.ZodType = z.ZodType> = {
  /** 对外契约用的标识，形如 `journal.getToday` */
  key: ToolKey;
  /** catalog 展示名 */
  title: string;
  /** 模型看到的说明：要写清「什么时候必须调用」，否则模型会凭记忆编造 */
  description: string;
  kind: AgentToolKind;
  confirm: AgentToolConfirm;
  /**
   * 覆盖本次工具结果回给模型的字符上限（默认 `RESULT_CHAR_BUDGET`）。
   *
   * 只给「深读」类工具用：posts.read 一次给 8000 字正文，若还按 4000 截，
   * 模型拿到的是一个被拦腰砍断的 JSON 串，连结果里的 nextFrom 游标都看不见。
   * 上限仍然必须存在 —— 工具结果是进对话 state 的，不设上限就是拿它吃满上下文。
   */
  resultCharBudget?: number;
  schema: TInput;
  run: (ctx: AgentToolContext, input: z.infer<TInput>) => Promise<unknown>;
  /**
   * 结构化展示载荷（引用卡等）：从工具结果里挑出「值得直接给用户看」的字段。
   *
   * 返回值过 `ToolResultPayloadSchema` 校验，不合契约 / 抛异常一律丢弃（只记日志），
   * 不能让展示层把主链路带崩。校验通过后随 tool.result 事件下发并落库，
   * 直播与回放同源 —— 前端不解析 resultPreview（那是截断的审计文本，装不下完整结构）。
   */
  resultPayload?: (data: unknown) => unknown;
  /**
   * 提案卡上给用户看的一句话摘要（仅 confirm:'proposal' 的工具有意义）。
   *
   * 用户是在卡片上做「批不批」的决定的，所以摘要必须说清「要往哪里写什么」；
   * 缺省会退化成工具标题，用户只能看到一句「待办」。
   * 拿得到 ctx：入参里只有数据库 id 的工具（updateTodo 等）可以借此把它解析成文本；
   * 允许 async，查库失败会被 safeSummary 兜底成标题，不能把主链路带崩。
   */
  proposalSummary?: (input: z.infer<TInput>, ctx: AgentToolContext) => string | Promise<string>;
  /**
   * 批准时可做的交互（选择 / 输入），落到提案的 interaction 字段。
   *
   * 描述符在提案生成时就固定：用户只能在预置的候选里筛 / 选 / 填已声明的字段，
   * 不存在「借交互之名新增写入通道」。生成失败或形状不合 schema 时按无交互处理，
   * 提案退化回「整条批 / 拒」，不能让交互把主链路带崩。
   */
  proposalInteraction?: (
    input: z.infer<TInput>,
    ctx: AgentToolContext,
  ) => ProposalInteraction | null | Promise<ProposalInteraction | null>;
};

/**
 * OpenAI 兼容端点限制 function name 为 `[a-zA-Z0-9_-]{1,64}`，命名空间用的点号会被 400 拒掉，
 * 所以对模型暴露下划线版本，对内仍然用 `key` 记事件与审计。
 */
export function toolNameForKey(key: ToolKey): string {
  return key.replace(/\./g, '_');
}

export function defineAgentTool<TInput extends z.ZodType>(
  definition: AgentToolDefinition<TInput>,
): AgentToolDefinition<TInput> {
  // 注册即校验：key 写错（少了命名空间）在启动期就炸，而不是等到第一次调用
  definition.key = ToolKeySchema.parse(definition.key) as ToolKey;
  return definition;
}

export type AgentLangChainTool = ReturnType<typeof createLangChainTool>;

/** 用一次 run 的 ctx 实例化一个可交给 `createAgent` 的工具 */
export function createLangChainTool(definition: AgentToolDefinition, ctx: AgentToolContext) {
  return tool(
    async (input: z.infer<typeof definition.schema>, runtime: ToolRuntime) =>
      executeToolCall(definition, ctx, input, runtime),
    {
      name: toolNameForKey(definition.key),
      description: definition.description,
      schema: definition.schema,
    },
  );
}

/**
 * 写工具（confirm:'proposal'）给模型看的那一份。
 *
 * 与只读工具的差别只有一个：**它不执行**。调用只会把一条候选写操作交给编排层，
 * 由 propose 节点落成提案记录；用户点了「批准执行」之后，才由 proposal-executor
 * 用同一份 zod schema 复验入参并真正调用 definition.run。
 *
 * 之所以让模型能「看到」写工具：模型必须先把要写的内容组织出来（正文、待办条目），
 * 才能形成一条待确认的提案；把写工具藏起来就等于让它编造内容而没有提案载体。
 */
export function createProposalLangChainTool(
  definition: AgentToolDefinition,
  ctx: AgentToolContext,
  collect: (candidate: AgentProposalCandidate) => void,
) {
  return tool(
    async (input: z.infer<typeof definition.schema>, runtime: ToolRuntime) =>
      recordProposalCall(definition, ctx, input, runtime, collect),
    {
      name: toolNameForKey(definition.key),
      description: definition.description,
      schema: definition.schema,
    },
  );
}

async function recordProposalCall(
  definition: AgentToolDefinition,
  ctx: AgentToolContext,
  input: unknown,
  runtime: ToolRuntime,
  collect: (candidate: AgentProposalCandidate) => void,
): Promise<unknown> {
  const startedAt = Date.now();
  const callId = runtime?.toolCallId ?? `${ctx.runId}:${Date.now()}`;
  const write = (event: unknown) => writeCustomEvent(runtime, event);

  try {
    assertToolContext(ctx);
  } catch (error) {
    logger.error(`工具上下文校验失败 tool=${definition.key} ${describe(error)}`);
    return { ok: false, error: '工具上下文校验失败', retryable: false };
  }

  write({
    type: 'tool.call',
    callId,
    toolKey: definition.key,
    agentKey: ctx.agentKey,
    argsPreview: previewText(input),
  });

  if (ctx.signal.aborted) {
    return { ok: false, error: '本次运行已被取消', retryable: false };
  }

  const summary = await safeSummary(definition, ctx, input);
  const interaction = await safeInteraction(definition, ctx, input);
  const candidate: AgentProposalCandidate = {
    toolKey: definition.key,
    args: input,
    summary,
    interaction,
    idempotencyKey: createIdempotencyKey(ctx.userId, ctx.runId, definition.key, input),
  };

  try {
    collect(candidate);
  } catch (error) {
    logger.warn(`提案登记失败 tool=${definition.key} ${describe(error)}`);
    return { ok: false, error: '提案暂时没能登记，稍后再试', retryable: true };
  }

  const latencyMs = Date.now() - startedAt;
  write({
    type: 'tool.result',
    callId,
    toolKey: definition.key,
    ok: true,
    latencyMs,
    resultPreview: '已生成待确认提案',
  });
  await ctx.onStep?.({
    toolKey: definition.key,
    args: input,
    result: `待确认提案：${summary}`,
    ok: true,
    latencyMs,
  });

  return {
    ok: true,
    proposed: true,
    summary,
    note: '已生成一条待确认提案，内容在提案卡上；用户确认后才会真正写入。请提醒用户去卡片里确认，不要声称已经写入。',
  };
}

/** 展示载荷：工具没声明、返回空、不合契约或生成抛异常，一律按「无载荷」退化 */
function safeResultPayload(definition: AgentToolDefinition, data: unknown): ToolResultPayload | null {
  if (!definition.resultPayload) {
    return null;
  }
  try {
    const raw = definition.resultPayload(data);
    if (raw === null || raw === undefined) {
      return null;
    }
    const parsed = ToolResultPayloadSchema.safeParse(raw);
    if (!parsed.success) {
      logger.warn(`工具展示载荷不合契约，已丢弃 tool=${definition.key} ${parsed.error.message}`);
      return null;
    }
    return parsed.data;
  } catch (error) {
    logger.debug(`工具展示载荷生成失败 tool=${definition.key} ${describe(error)}`);
    return null;
  }
}

/** 提案摘要：工具自己给的就用它，没给（或生成失败）就用标题兜底 */
async function safeSummary(
  definition: AgentToolDefinition,
  ctx: AgentToolContext,
  input: unknown,
): Promise<string> {
  try {
    const summary = await definition.proposalSummary?.(input as never, ctx);
    if (typeof summary === 'string' && summary.trim()) {
      return previewText(summary.trim(), 200);
    }
  } catch (error) {
    logger.debug(`提案摘要生成失败 tool=${definition.key} ${describe(error)}`);
  }
  return definition.title;
}

/** 提案交互项：工具没声明、生成失败或形状不合 schema，一律按「无交互」退化 */
async function safeInteraction(
  definition: AgentToolDefinition,
  ctx: AgentToolContext,
  input: unknown,
): Promise<ProposalInteraction | null> {
  if (!definition.proposalInteraction) {
    return null;
  }
  try {
    const raw = await definition.proposalInteraction(input as never, ctx);
    if (!raw) {
      return null;
    }
    const parsed = ProposalInteractionSchema.safeParse(raw);
    if (!parsed.success) {
      logger.warn(`提案交互项不合契约，退化为无交互 tool=${definition.key} ${parsed.error.message}`);
      return null;
    }
    return parsed.data;
  } catch (error) {
    logger.debug(`提案交互项生成失败 tool=${definition.key} ${describe(error)}`);
    return null;
  }
}

/**
 * 幂等键：同一用户 + 同一次 run + 同一工具 + 同一份入参 → 同一个键。
 *
 * 它的作用是「同一次 run 里重复提议不产生第二条待确认提案」（模型在同一次回复里
 * 重复提议同一件事）。入参先做键排序再序列化，否则字段顺序不同会被当成两个不同的动作。
 *
 * 键必须带上 runId：提案一旦被拒绝 / 执行 / 过期就是历史，用户之后再次发起同一动作
 * 应当得到一条**新的**待确认提案。若键跨 run 永久唯一，upsert 会命中那条终态旧记录，
 * 前端弹出一张「新」卡片，点批准却撞上「提案已经是 rejected 状态」。
 * 跨 run 的重复提交由「存在待审批提案时拒绝新消息」那条守卫挡住，不靠这个键。
 */
export function createIdempotencyKey(userId: string, runId: string, toolKey: string, args: unknown): string {
  return createHash('sha256')
    .update(`${userId}|${runId}|${toolKey}|${stableStringify(args)}`)
    .digest('hex');
}

/** 键排序的 JSON 序列化：同一个对象无论字段顺序如何都得到同一串 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

async function executeToolCall(
  definition: AgentToolDefinition,
  ctx: AgentToolContext,
  input: unknown,
  runtime: ToolRuntime,
): Promise<unknown> {
  const startedAt = Date.now();
  const callId = runtime?.toolCallId ?? `${ctx.runId}:${Date.now()}`;
  const write = (event: unknown) => writeCustomEvent(runtime, event);

  // ctx 与 run 错配是服务端装配 bug，不是模型能修的问题：结构化失败 + 服务端日志，别让它摸到别人数据
  try {
    assertToolContext(ctx);
  } catch (error) {
    logger.error(`工具上下文校验失败 tool=${definition.key} ${describe(error)}`);
    return await fail(definition, ctx, runtime, callId, startedAt, '工具上下文校验失败', false, input);
  }

  write({
    type: 'tool.call',
    callId,
    toolKey: definition.key,
    agentKey: ctx.agentKey,
    argsPreview: previewText(input),
  });

  if (ctx.signal.aborted) {
    return await fail(definition, ctx, runtime, callId, startedAt, '本次运行已被取消', false, input);
  }

  try {
    const data = await definition.run(ctx, input as never);
    const budget = definition.resultCharBudget ?? RESULT_CHAR_BUDGET;
    const serialized = previewText(data, budget);
    const latencyMs = Date.now() - startedAt;
    const eventPreview = previewText(serialized);
    const payload = safeResultPayload(definition, data);
    write({
      type: 'tool.result',
      callId,
      toolKey: definition.key,
      ok: true,
      latencyMs,
      resultPreview: eventPreview,
      ...(payload ? { payload } : {}),
    });
    // 落库与事件用同一个口径的预览，回放出来的轨迹才不会比直播多一截或少一截；
    // 这里 await 是为了 step 的 index 与事件顺序一致，不靠它保证写入成功（内部已吞异常）
    await ctx.onStep?.({ toolKey: definition.key, args: input, result: eventPreview, payload, ok: true, latencyMs });
    return serialized.length >= budget
      ? { ok: true, truncated: true, data: serialized }
      : { ok: true, data };
  } catch (error) {
    const retryable = isRetryable(error);
    // 内部细节只进服务端日志，模型与前端看到的是这一句
    logger.warn(`工具 ${definition.key} 执行失败 user=${ctx.userId} ${describe(error)}`, error);
    return await fail(definition, ctx, runtime, callId, startedAt, describeError(error), retryable, input);
  }
}

async function fail(
  definition: AgentToolDefinition,
  ctx: AgentToolContext,
  runtime: ToolRuntime,
  callId: string,
  startedAt: number,
  message: string,
  retryable: boolean,
  args: unknown,
): Promise<unknown> {
  const latencyMs = Date.now() - startedAt;
  writeCustomEvent(runtime, {
    type: 'tool.result',
    callId,
    toolKey: definition.key,
    ok: false,
    latencyMs,
    resultPreview: '',
    error: message,
  });
  await ctx.onStep?.({ toolKey: definition.key, args, result: message, ok: false, latencyMs });
  return { ok: false, error: message, retryable };
}

/**
 * writer 只有在图以流式方式跑起来时才存在（`streamMode: 'custom'`）；
 * 单测里直接 invoke 时为 null，静默跳过即可，不能让可观测性代码把主链路带崩。
 */
function writeCustomEvent(runtime: ToolRuntime, event: unknown): void {
  try {
    runtime?.writer?.(event);
  } catch (error) {
    logger.debug(`自定义事件写入失败：${describe(error)}`);
  }
}

/** 面向用户可读的失败原因：领域层的 404 / 400 有现成文案，其余一律不透传原文 */
function describeError(error: unknown): string {
  if (error instanceof HttpException) {
    const status = error.getStatus();
    if (status === 404) {
      return '没有找到对应记录';
    }
    if (status === 403) {
      return '当前账号无权访问该记录';
    }
    if (status === 429) {
      return '访问太频繁，稍后再试';
    }
    if (status >= 400 && status < 500) {
      const message = error.message;
      return message && message.length <= 120 ? message : '参数不被接受';
    }
  }
  return '工具暂时不可用';
}

function isRetryable(error: unknown): boolean {
  if (error instanceof HttpException) {
    const status = error.getStatus();
    return status === 429 || status >= 500;
  }
  return true;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
