import { Logger } from '@nestjs/common';
import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import type { ToolKey } from '@maple/shared';
import { DIRECT_AGENT } from '../../registry/index.js';
import { emitEvent, type GraphWriter } from '../events.js';
import type { SupervisorRunDeps } from '../deps.js';
import type { SupervisorStateType } from '../supervisor.state.js';

/**
 * propose：把 worker 攒下的候选写操作变成「等用户确认的提案」。
 *
 * 一期没有任何写工具，这一节恒为空跑 —— 但骨架现在就立在这里：
 * 写工具接入时只需让工具把候选塞进 `pendingProposals`，本节点之后的链路（提案落库、
 * 事件、审计、清空 channel、awaiting_confirm）不用再动。
 *
 * 关键约束：这里**只落提案，绝不执行**。真正执行走 proposal-executor，由用户确认后带着
 * 同一份 zod schema 复验入参，身份仍然只来自确认那一刻的 viewer。
 */
const logger = new Logger('AgentPropose');

export function createProposeNode(deps: SupervisorRunDeps) {
  return async (state: SupervisorStateType, config?: LangGraphRunnableConfig) => {
    const pending = state.pendingProposals ?? [];
    if (pending.length === 0) {
      return {};
    }

    const writer: GraphWriter = config?.writer;
    const agentKey = state.activeAgent || DIRECT_AGENT.key;
    if (!deps.proposals) {
      // 有候选却没有提案通道，是服务端装配漏了依赖。丢弃而不是直接执行 —— 静默写入是最坏的结果
      logger.error(`缺少提案通道，丢弃 ${pending.length} 个候选写操作 run=${deps.ctx.runId}`);
      return { pendingProposals: [] };
    }

    for (const item of pending) {
      const recorded = await deps.proposals.record({
        agentKey,
        toolKey: item.toolKey,
        args: item.args,
        summary: item.summary,
        idempotencyKey: item.idempotencyKey,
      });
      if (!recorded) {
        continue;
      }
      emitEvent(writer, {
        type: 'proposal.created',
        proposalId: recorded.id,
        toolKey: item.toolKey as ToolKey,
        summary: item.summary,
        expiresAt: recorded.expiresAt ? recorded.expiresAt.toISOString() : null,
      });
      await deps.audit.step({
        agentKey,
        kind: 'proposal',
        toolKey: item.toolKey,
        args: item.args,
        result: { proposalId: recorded.id },
      });
    }

    // 覆盖语义：清空这一格，否则同一 thread 的下一次 resume 会重复提案
    return { pendingProposals: [] };
  };
}
