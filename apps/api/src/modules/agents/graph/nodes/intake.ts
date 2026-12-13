import { HumanMessage } from '@langchain/core/messages';
import { DIRECT_AGENT, SUB_AGENTS } from '../../registry/index.js';
import { fallbackRoute, shouldAskSupervisor } from '../../registry/supervisor/supervisor.prompt.js';
import { DIRECT_PLAN_TARGET, type AgentPlan, type SupervisorStateType } from '../supervisor.state.js';
import type { SupervisorRunDeps } from '../deps.js';

/**
 * intake：把用户输入接进 state，并尽量在这一节就把路由定下来。
 *
 * 三条 fast-path，目的是**能不开路由模型就不开**：
 * - 用户显式点名（前端选了某个智能体）→ 直接用它；
 * - 注册表里根本没有可路由的子智能体 → 必然 direct，问了模型也只会得到 direct；
 * - 其余情况留 `plan: null`，交给 supervisor 节点判断。
 *
 * 一期恒走第二条，省掉一次模型调用。
 */
export function createIntakeNode(deps: SupervisorRunDeps) {
  return (_state: SupervisorStateType) => ({
    messages: [new HumanMessage(deps.message)],
    plan: fastPathPlan(deps.requestedAgentKey),
    activeAgent: DIRECT_AGENT.key,
    stopReason: null,
    answer: '',
  });
}

function fastPathPlan(requestedAgentKey?: string): AgentPlan | null {
  if (requestedAgentKey) {
    if (requestedAgentKey === DIRECT_AGENT.key) {
      return { next: DIRECT_PLAN_TARGET, reason: 'requested-direct' };
    }
    const hit = SUB_AGENTS.find((agent) => agent.key === requestedAgentKey);
    if (hit) {
      return { next: hit.key, reason: 'requested' };
    }
    // 点名了一个不存在（或未开放）的智能体：不报错，降级成让 supervisor/主智能体接着判
  }
  if (!shouldAskSupervisor()) {
    return { ...fallbackRoute(), reason: 'no-routable-agents' };
  }
  return null;
}
