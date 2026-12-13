import { Logger } from '@nestjs/common';
import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import type { ToolKey } from '@maple/shared';
import { DIRECT_AGENT } from '../../registry/index.js';
import { emitEvent, type GraphWriter } from '../events.js';
import { previewArgs } from '../../runtime/preview.js';
import type { SupervisorRunDeps } from '../deps.js';
import type { SupervisorStateType } from '../supervisor.state.js';

/**
 * propose：把 worker 攒下的候选写操作变成「等用户确认的提案」。
 *
 * 写工具接入后这一节不再空跑：子智能体调用的写工具只会登记候选，
 * 本节点把它们落成提案记录并发 `proposal.created` 事件，
 * run 以 `awaiting_confirm` 收尾，前端弹提案卡。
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
        interaction: item.interaction ?? null,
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
        // 把「要写什么」一起发给前端：用户是在卡片上做批不批的决定，
        // 只给一句摘要的话，他没法判断要不要批
        args: previewArgs(item.args),
        // 交互项同样透传：前端靠它渲染勾选 / 单选 / 输入控件，不等回放就能用
        interaction: item.interaction ?? null,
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
