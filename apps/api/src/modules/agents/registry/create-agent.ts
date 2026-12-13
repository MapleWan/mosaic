import { createAgent, type AnyAgentMiddleware } from 'langchain';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { ChatOpenAI } from '@langchain/openai';
import { buildAgentTools, buildProposalTools } from '../tools/registry.js';
import type { AgentProposalCandidate, AgentToolContext } from '../tools/tool-context.js';
import type { AgentDefinition } from './types.js';

/**
 * 按智能体定义装配一个可执行的 agent。
 *
 * 主智能体与子智能体走的是同一条装配路径，区别只在 `definition`：
 * system prompt、可见工具集、上下文上限全部来自注册表里的定义。
 *
 * 工具分两批进来：
 * - 只读工具直接给模型调用；
 * - 写工具也给模型调用，但它们只会登记候选（`onProposal`），真正执行等用户批准。
 *
 * 每次 run 都要重新构造：工具实例闭包绑定了本次的 ctx（含 viewer），
 * 因此一个 agent 实例绝不能跨请求复用。
 */
export function createRegistryAgent(params: {
  definition: AgentDefinition;
  model: ChatOpenAI;
  ctx: AgentToolContext;
  middleware?: readonly AnyAgentMiddleware[];
  checkpointer?: BaseCheckpointSaver;
  /** 写工具被调用时的回调：把候选写操作交给编排层 */
  onProposal?: (candidate: AgentProposalCandidate) => void;
}) {
  const { definition, ctx } = params;
  const collect = params.onProposal ?? (() => undefined);

  return createAgent({
    model: params.model,
    tools: [
      ...buildAgentTools(ctx, definition.toolKeys),
      ...buildProposalTools(ctx, definition.toolKeys, collect),
    ],
    systemPrompt: definition.systemPrompt,
    middleware: params.middleware,
    checkpointer: params.checkpointer,
  });
}
