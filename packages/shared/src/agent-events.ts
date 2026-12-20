import { z } from 'zod';
import { AgentKeySchema, AgentRunStatusSchema, AgentRunUsageSchema, ProposalInteractionSchema, ToolKeySchema, ToolResultPayloadSchema } from './agents.js';

/**
 * 智能体 SSE 事件契约。
 *
 * 服务端把 LangGraph 的流（streamMode: messages + custom）翻译成这里的事件后再下发，
 * 前端只认这个联合类型 —— LangGraph 换版本、换编排方式都不应该波及前端。
 *
 * 每个事件的 `type` 与 SSE 的 `event:` 字段同名；SSE 的 `id:` 由服务端按 run 内单调递增
 * 序号填写，供 `Last-Event-ID` 断线续传时跳过已消费的事件。
 */

/** 助手回复的增量文本；messageId 用于把同一轮的多个 token 事件归到同一条气泡 */
export const TokenEventSchema = z.object({
  type: z.literal('token'),
  messageId: z.string(),
  text: z.string(),
});

/** 主智能体把控制权交给某个子智能体（本期只有 assistant 自己） */
export const AgentStartedEventSchema = z.object({
  type: z.literal('agent.started'),
  agentKey: AgentKeySchema,
  title: z.string(),
});

export const ToolCallEventSchema = z.object({
  type: z.literal('tool.call'),
  callId: z.string(),
  toolKey: ToolKeySchema,
  agentKey: AgentKeySchema,
  /** 入参预览（服务端已截断，绝不含凭据） */
  argsPreview: z.string(),
});

export const ToolResultEventSchema = z.object({
  type: z.literal('tool.result'),
  callId: z.string(),
  toolKey: ToolKeySchema,
  ok: z.boolean(),
  latencyMs: z.number().int().min(0),
  resultPreview: z.string(),
  /** 失败时面向用户的原因（如「未找到该记录」），不含堆栈 */
  error: z.string().optional(),
  /** 结构化展示载荷（引用卡等）；与回放里 AgentStepDto.payload 同源同形 */
  payload: ToolResultPayloadSchema.optional(),
});

/** 子智能体回传的结构化产物；本期 direct 路径不发，留给后续注册表填充 */
export const ArtifactEventSchema = z.object({
  type: z.literal('artifact'),
  agentKey: AgentKeySchema,
  /** 产物摘要，完整内容走 GET /agents/conversations/:id 回放 */
  summary: z.string(),
  data: z.unknown(),
});

export const ProposalCreatedEventSchema = z.object({
  type: z.literal('proposal.created'),
  proposalId: z.string(),
  toolKey: ToolKeySchema,
  summary: z.string(),
  expiresAt: z.string().nullable(),
  /**
   * 待写入的内容（工具入参）。
   * 用户确认前必须看到「到底要写什么」，所以这里带全文（服务端已对超长字符串做截断）。
   */
  args: z.unknown().optional(),
  /** 批准时可做的交互（选择 / 输入）；与 AgentProposalDto.interaction 同源 */
  interaction: ProposalInteractionSchema.nullable().optional(),
});

export const RunStartedEventSchema = z.object({
  type: z.literal('run.started'),
  runId: z.string(),
  conversationId: z.string(),
});

export const RunFinishedEventSchema = z.object({
  type: z.literal('run.finished'),
  runId: z.string(),
  conversationId: z.string(),
  status: AgentRunStatusSchema,
  usage: AgentRunUsageSchema,
  /** 预算触顶时为 true，前端据此在回复尾部补截断说明 */
  truncated: z.boolean(),
});

export const RunFailedEventSchema = z.object({
  type: z.literal('run.failed'),
  runId: z.string().nullable(),
  conversationId: z.string(),
  code: z.string(),
  message: z.string(),
});

export const AgentStreamEventSchema = z.discriminatedUnion('type', [
  RunStartedEventSchema,
  AgentStartedEventSchema,
  ToolCallEventSchema,
  ToolResultEventSchema,
  TokenEventSchema,
  ArtifactEventSchema,
  ProposalCreatedEventSchema,
  RunFinishedEventSchema,
  RunFailedEventSchema,
]);
export type AgentStreamEvent = z.infer<typeof AgentStreamEventSchema>;

/** 心跳帧：长工具调用期间维持连接，前端忽略即可（不是 AgentStreamEvent 的一员） */
export const AGENT_SSE_HEARTBEAT = 'heartbeat';
