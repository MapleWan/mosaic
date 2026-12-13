import { HttpException, Logger } from '@nestjs/common';
import { tool, type ToolRuntime } from '@langchain/core/tools';
import { ToolKeySchema, type ToolKey } from '@maple/shared';
import { z } from 'zod';
import type { AgentToolContext } from './tool-context.js';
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
  schema: TInput;
  run: (ctx: AgentToolContext, input: z.infer<TInput>) => Promise<unknown>;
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
    const serialized = previewText(data, RESULT_CHAR_BUDGET);
    const latencyMs = Date.now() - startedAt;
    const eventPreview = previewText(serialized);
    write({
      type: 'tool.result',
      callId,
      toolKey: definition.key,
      ok: true,
      latencyMs,
      resultPreview: eventPreview,
    });
    // 落库与事件用同一个口径的预览，回放出来的轨迹才不会比直播多一截或少一截；
    // 这里 await 是为了 step 的 index 与事件顺序一致，不靠它保证写入成功（内部已吞异常）
    await ctx.onStep?.({ toolKey: definition.key, args: input, result: eventPreview, ok: true, latencyMs });
    return serialized.length >= RESULT_CHAR_BUDGET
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
