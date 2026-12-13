import type { SupervisorRunDeps } from '../deps.js';
import type { SupervisorStateType } from '../supervisor.state.js';

/**
 * finalize：把 run 的收尾结论写回 state，供 run 落库与会话回放。
 *
 * 正文与预算触顶说明都由 worker 直接接在回复尾部发出去了（同一条气泡），这一节不再产生
 * 用户可见内容 —— 它只负责把「为什么停在这里」变成可回放的字段。
 */
export function createFinalizeNode(deps: SupervisorRunDeps) {
  return async (state: SupervisorStateType) => {
    const snapshot = deps.budget.snapshot();
    const stopReason = deps.ctx.signal.aborted ? 'cancelled' : (snapshot.stopReason ?? 'completed');
    return { budget: snapshot, stopReason };
  };
}
