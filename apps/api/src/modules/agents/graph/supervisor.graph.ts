import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import { createIntakeNode } from './nodes/intake.js';
import { createSupervisorNode } from './nodes/supervisor.js';
import { createWorkerNode } from './nodes/worker.js';
import { createProposeNode } from './nodes/propose.js';
import { createFinalizeNode } from './nodes/finalize.js';
import { SupervisorState, type SupervisorStateType } from './supervisor.state.js';
import type { SupervisorRunDeps } from './deps.js';

/**
 * 主编排图：intake → supervisor → worker → propose → finalize。
 *
 * 拓扑刻意是**直线**而不是按 `plan.next` 分支的条件边：worker 节点自己去注册表里取执行者，
 * 于是接入第一个子智能体时改的是注册表，不是这张图。现在就画两条分支等于写一条永远不会
 * 走到的死路，还会让它免测。
 *
 * `checkpointer` 挂在**外层图**上，thread_id 由 runner 传成 conversationId；内层 agent 不接
 * checkpointer，理由见 `nodes/worker.ts`。
 */
export function buildSupervisorGraph(deps: SupervisorRunDeps, checkpointer?: BaseCheckpointSaver) {
  return new StateGraph(SupervisorState)
    .addNode('intake', createIntakeNode(deps))
    .addNode('supervisor', createSupervisorNode(deps))
    .addNode('worker', createWorkerNode(deps))
    .addNode('propose', createProposeNode(deps))
    .addNode('finalize', createFinalizeNode(deps))
    .addEdge(START, 'intake')
    .addEdge('intake', 'supervisor')
    .addEdge('supervisor', 'worker')
    .addEdge('worker', 'propose')
    .addEdge('propose', 'finalize')
    .addEdge('finalize', END)
    .compile({ checkpointer });
}

export type CompiledSupervisorGraph = ReturnType<typeof buildSupervisorGraph>;
export type SupervisorGraphState = SupervisorStateType;
