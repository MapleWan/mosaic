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
    messages: [humanMessageFor(deps)],
    plan: fastPathPlan(deps.requestedAgentKey),
    activeAgent: DIRECT_AGENT.key,
    stopReason: null,
    answer: '',
  });
}

/**
 * 把文字与图片压成同一条 HumanMessage。
 *
 * 用 OpenAI 兼容的 `image_url` 块 + data URL：四家预设走的都是兼容端点，
 * 字节内联后模型侧不需要能访问我们的私有图片地址。可以只发图不说话，
 * 但得给一句占位文字，否则部分端点会拒掉只有图片的 content。
 */
function humanMessageFor(deps: SupervisorRunDeps): HumanMessage {
  const images = deps.attachments ?? [];
  if (images.length === 0) {
    return new HumanMessage(deps.message);
  }
  return new HumanMessage({
    content: [
      { type: 'text', text: deps.message || '请看这几张图。' },
      ...images.map((image) => ({
        type: 'image_url' as const,
        image_url: { url: image.dataUrl },
      })),
    ],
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
