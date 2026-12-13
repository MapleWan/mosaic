import { Logger } from '@nestjs/common';
import { SystemMessage } from '@langchain/core/messages';
import { DIRECT_AGENT, routableAgentKeys } from '../../registry/index.js';
import {
  SUPERVISOR_AGENT_KEY,
  buildRouteTextPrompt,
  buildSupervisorSystemPrompt,
  fallbackRoute,
  type SupervisorRoute,
} from '../../registry/supervisor/supervisor.prompt.js';
import {
  buildRouteTool,
  extractNextFromText,
  extractRoutePayload,
  type RoutePayload,
} from '../../registry/supervisor/route.js';
import { readMessageUsage } from '../usage.js';
import { limitHistoryImages, trimMessages } from '../trim.js';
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
    let usage = { input: 0, output: 0 };

    deps.budget.reserveStep();
    const allowed = [DIRECT_PLAN_TARGET, ...routableAgentKeys()];
    try {
      // 自己声明路由工具、自己解析参数：withStructuredOutput 的基类实现要求参数严格符合
      // zod schema，而部分 OpenAI 兼容端点会把参数写成裸字符串（"journal-keeper"），
      // 在它那里就变成一次静默降级 direct —— 子智能体永远不会被调用。
      const bound = deps.model.bindTools([buildRouteTool()]);
      const messages = [
        new SystemMessage(buildSupervisorSystemPrompt()),
        // 路由只需要文字就能判断交给谁：去掉图片块，不为像素花视觉 token
        ...trimMessages(limitHistoryImages(state.messages, 0), DIRECT_AGENT.modelPolicy.maxContextChars),
      ];
      const response = await bound.invoke(messages, { signal: deps.ctx.signal });
      usage = readMessageUsage(response);
      deps.budget.addUsage(usage.input, usage.output);
      const payload = extractRoutePayload(response, allowed);
      route = normalizeRoute(payload);
      if (!payload) {
        // 连候选名都没读到：换纯文本再问一次，仍不行才算判断失败
        const textRoute = await routeByText(deps, state, allowed, (u) => {
          usage = mergeUsage(usage, u);
        });
        if (textRoute) {
          route = textRoute;
        } else {
          failed = true;
          logger.warn('路由判断失败：模型没有给出可解析的候选，降级 direct');
        }
      }
    } catch (error) {
      // 端点把 tool_call 参数写成非法 JSON 时，LangChain 会在 invoke 内部就抛错，
      // 宽松解析够不着（参数还没到我们手里）。这时不带工具再问一次纯文本。
      const textRoute = await routeByText(deps, state, allowed, (u) => {
        usage = mergeUsage(usage, u);
      });
      if (textRoute) {
        route = textRoute;
      } else {
        failed = true;
        route = fallbackRoute();
        logger.warn(`路由判断失败，降级 direct：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    await deps.audit.step({
      agentKey: SUPERVISOR_AGENT_KEY,
      kind: 'model',
      result: route,
      ok: !failed,
      latencyMs: Date.now() - startedAt,
      tokensIn: usage.input,
      tokensOut: usage.output,
    });

    return { plan: { next: route.next, instruction: route.instruction, reason: route.reason } };
  };
}

/**
 * 纯文本兜底路由：不再带工具，只问模型一个词。
 *
 * 为什么不复用上面的 bindTools 路径：端点把 tool_call 参数写成非法 JSON 时，
 * LangChain 会在 invoke 内部就抛错 —— 参数还没到我们手里，宽松解析救不了。
 * 不带工具就不会有 tool_call，也就没有参数可解析。
 */
async function routeByText(
  deps: SupervisorRunDeps,
  state: SupervisorStateType,
  allowed: readonly string[],
  onUsage: (usage: { input: number; output: number }) => void,
): Promise<SupervisorRoute | null> {
  try {
    const response = await deps.model.invoke(
      [
        new SystemMessage(buildRouteTextPrompt(allowed)),
        ...trimMessages(limitHistoryImages(state.messages, 0), DIRECT_AGENT.modelPolicy.maxContextChars),
      ],
      { signal: deps.ctx.signal },
    );
    const usage = readMessageUsage(response);
    deps.budget.addUsage(usage.input, usage.output);
    onUsage(usage);
    const next = extractNextFromText(response.text ?? '', allowed);
    return next ? { next, reason: '路由工具不可用，按文本兜底判定' } : null;
  } catch {
    // 连纯文本都问不出来：交给上层降级 direct
    return null;
  }
}

/** 两次调用的 token 用量要累加，否则审计里会少算一半 */
function mergeUsage(
  a: { input: number; output: number },
  b: { input: number; output: number },
): { input: number; output: number } {
  return { input: a.input + b.input, output: a.output + b.output };
}

/**
 * 即便路由参数形态不统一，这里仍然自己判一次：
 * 候选名不在白名单里的一律回退 direct，绝不让路由结论把 run 带到一个不存在的智能体上。
 */
function normalizeRoute(payload: RoutePayload | null): SupervisorRoute {
  const next = payload?.next;
  const allowed = [DIRECT_PLAN_TARGET, ...routableAgentKeys()];
  if (typeof next !== 'string' || !allowed.includes(next)) {
    return fallbackRoute();
  }
  const instruction = payload?.instruction;
  const reason = payload?.reason;
  return {
    next,
    instruction: typeof instruction === 'string' ? instruction : undefined,
    reason: typeof reason === 'string' ? reason : undefined,
  };
}
