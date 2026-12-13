import type { ChatOpenAI } from '@langchain/openai';
import type { AgentImageInput, ProposalInteraction } from '@maple/shared';
import type { AgentToolContext } from '../tools/tool-context.js';
import type { RunAuditRecorder } from '../runtime/audit.service.js';
import type { RunBudget } from '../runtime/budget.js';

/**
 * 编排图的运行期依赖。
 *
 * 这些对象全都**不进 state**：一次 run 构造一份，靠闭包传进节点。
 * 于是 checkpoint 里只有对话与计划这类可公开回放的数据，身份、凭据、服务引用一概不落库。
 */
export type SupervisorRunDeps = {
  ctx: AgentToolContext;
  /** 本次 run 绑定的聊天模型（已按用户配置解出凭据并包好 safe-fetch） */
  model: ChatOpenAI;
  budget: RunBudget;
  audit: RunAuditRecorder;
  /** 用户这轮的原始输入；由 intake 节点变成 HumanMessage 写进 state */
  message: string;
  /**
   * 本轮提问附带的图片（已压缩的 data URL）。
   *
   * 只能内联传字节：图片库里的图默认 private，外部模型端点抓不到那个地址。
   */
  attachments?: AgentImageInput[];
  /** 前端显式点名的智能体，可空 */
  requestedAgentKey?: string;
  /** 提案落库通道（propose 节点用）；一期没有写工具，永远不被调用 */
  proposals?: ProposalRecorder;
};

export type ProposalRecorder = {
  record(input: {
    agentKey: string;
    toolKey: string;
    args: unknown;
    summary: string;
    /** 批准时可做的交互（选择 / 输入）；空 = 只能整条批 / 拒 */
    interaction?: ProposalInteraction | null;
    idempotencyKey: string;
  }): Promise<{ id: string; expiresAt: Date | null } | null>;
};
