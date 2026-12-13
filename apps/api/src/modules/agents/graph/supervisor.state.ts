import { Annotation, MessagesAnnotation } from '@langchain/langgraph';
import type { ProposalInteraction } from '@maple/shared';
import type { BudgetSnapshot } from '../runtime/budget.js';

/**
 * 编排图的状态。
 *
 * 一条硬性约束：这里**不允许出现 viewer / userId 之外的身份信息、领域服务、AbortSignal**。
 * StateGraph 会把每一节的值序列化进 `checkpoints` 表长期留存，任何凭据或身份对象写进来
 * 都等于把它落库。运行期需要的东西一律走节点闭包（见 `supervisor.graph.ts`）。
 */

/** supervisor 一次路由的结论 */
export type AgentPlan = {
  /** 'direct' 或注册表里的子智能体 key */
  next: string;
  /** 给执行者的一句补充，来自 supervisor；可能为空 */
  instruction?: string;
  /** 路由理由，只进审计 */
  reason?: string;
};

/** `plan.next` 的保留值：交给主智能体自己回答 */
export const DIRECT_PLAN_TARGET = 'direct';

/** worker 交给 propose 节点的候选写操作 */
export type PendingProposalInput = {
  toolKey: string;
  args: unknown;
  summary: string;
  /** 批准时可做的交互（选择 / 输入）；空 = 只能整条批 / 拒 */
  interaction?: ProposalInteraction | null;
  /** 同一次 run 里重复提议同一动作时复用同一条提案，不产生第二次待确认 */
  idempotencyKey: string;
};

/** 后写覆盖的普通通道（LangGraph 默认就是 last-value，这里显式写出来是为了带 default） */
function replace<T>(initial: () => T) {
  return Annotation<T>({ reducer: (_previous, next) => next, default: initial });
}

export const SupervisorState = Annotation.Root({
  ...MessagesAnnotation.spec,
  /** 路由结论；intake 写 fast-path 结果，supervisor 节点可覆盖 */
  plan: replace<AgentPlan | null>(() => null),
  /** 子智能体回传的结构化产物，按 agentKey 归组（一期恒为空） */
  artifacts: Annotation<Record<string, unknown>>({
    reducer: (previous, next) => ({ ...previous, ...next }),
    default: () => ({}),
  }),
  /**
   * 需要用户确认后才执行的写操作（一期没有写工具，恒为空）。
   * 用覆盖而非追加语义：propose 节点落库后要能把这一格清空，否则下一轮 resume 会重复提案。
   */
  pendingProposals: replace<PendingProposalInput[]>(() => []),
  /** 预算快照，finalize 据此决定要不要在回复尾部补截断说明 */
  budget: replace<BudgetSnapshot | null>(() => null),
  /** 本轮真正执行的智能体 key，审计与前端气泡归组用 */
  activeAgent: replace<string>(() => 'assistant'),
  /** run 结束的原因：completed / 预算触顶 / 取消 / 失败 */
  stopReason: replace<string | null>(() => null),
  /** 主智能体本轮的最终正文，finalize 之外不需要它，留给 run 落库与回放 */
  answer: replace<string>(() => ''),
});

export type SupervisorStateType = typeof SupervisorState.State;
