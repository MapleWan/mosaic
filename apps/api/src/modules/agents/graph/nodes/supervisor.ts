import { Logger } from '@nestjs/common';
import { SystemMessage } from '@langchain/core/messages';
import { DIRECT_AGENT, routableAgentKeys } from '../../registry/index.js';
import {
  SUPERVISOR_AGENT_KEY,
  buildRouteSchema,
  buildSupervisorSystemPrompt,
  fallbackRoute,
  type SupervisorRoute,
} from '../../registry/supervisor/supervisor.prompt.js';
import { trimMessages } from '../trim.js';
import { DIRECT_PLAN_TARGET, type SupervisorStateType } from '../supervisor.state.js';
import type { SupervisorRunDeps } from '../deps.js';

/**
 * supervisor：唯一有资格决定「这轮交给谁」的地方。
 *
 * 两条不变量：
 * - `intake` 已经定下 plan 时这里一步都不做（一期恒如此，压根不产生模型调用）；
 * - 判断失败一律降级 direct。路由是优化项不是功能项，不能因为一次结构化输出失败就把用户的请求打回去。
 */
const logger = new Logger('AgentSupervisor');

export function createSupervisorNode(deps: SupervisorRunDeps) {
  return async (state: SupervisorStateType) => {
    if (state.plan !== null) {
      return {};
    }

    const startedAt = Date.now();
    let route: SupervisorRoute = fallbackRoute();
    let failed = false;

    deps.budget.reserveStep();
    try {
      const structured = deps.model.withStructuredOutput(buildRouteSchema(), { includeRaw: false });
      const messages = [
        new SystemMessage(buildSupervisorSystemPrompt()),
        ...trimMessages(state.messages, DIRECT_AGENT.modelPolicy.maxContextChars),
      ];
      const result = await structured.invoke(messages, { signal: deps.ctx.signal });
      route = normalizeRoute(result);
    } catch (error) {
      failed = true;
      route = fallbackRoute();
      logger.warn(`路由判断失败，降级 direct：${error instanceof Error ? error.message : String(error)}`);
    }

    await deps.audit.step({
      agentKey: SUPERVISOR_AGENT_KEY,
      kind: 'model',
      result: route,
      ok: !failed,
      latencyMs: Date.now() - startedAt,
    });

    return { plan: { next: route.next, instruction: route.instruction, reason: route.reason } };
  };
}

/**
 * 即便 `z.enum` 已经在 SDK 层挡过一轮，这里仍然自己判一次：
 * 结构化输出走的是 JSON 解析路径，某些兼容端点会绕过 tool_choice 约束给出任意字符串。
 */
function normalizeRoute(value: unknown): SupervisorRoute {
  const next = (value as { next?: unknown })?.next;
  const allowed = [DIRECT_PLAN_TARGET, ...routableAgentKeys()];
  if (typeof next !== 'string' || !allowed.includes(next)) {
    return fallbackRoute();
  }
  const instruction = (value as { instruction?: unknown })?.instruction;
  const reason = (value as { reason?: unknown })?.reason;
  return {
    next,
    instruction: typeof instruction === 'string' ? instruction : undefined,
    reason: typeof reason === 'string' ? reason : undefined,
  };
}
