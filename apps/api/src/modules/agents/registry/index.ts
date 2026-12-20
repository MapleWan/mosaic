import { ASSISTANT_DEFINITION } from './assistant/assistant.agent.js';
import { JOURNAL_KEEPER_DEFINITION } from './journal-keeper/journal-keeper.agent.js';
import { KNOWLEDGE_SEEKER_DEFINITION } from './knowledge-seeker/knowledge-seeker.agent.js';
import { AGENT_TOOLS, listAgentToolCatalog } from '../tools/registry.js';
import type { AgentDefinition } from './types.js';

/**
 * 智能体注册表。
 *
 * 现在有三个执行者：主智能体（direct）、每日记录管家（journal-keeper）与
 * 知识馆员（knowledge-seeker）。
 * `intake` / `supervisor` 两个节点都是先问「注册表里有没有可路由的子智能体」，
 * 所以接入子智能体时编排图的代码一行都不用改——改的只是这里的一行数组。
 */
export const SUB_AGENTS: readonly AgentDefinition[] = [
  JOURNAL_KEEPER_DEFINITION,
  KNOWLEDGE_SEEKER_DEFINITION,
];

/** direct 路径的执行者，永远可用（不受 SUB_AGENTS 影响） */
export const DIRECT_AGENT: AgentDefinition = ASSISTANT_DEFINITION;

/** 全部已定义的智能体：主智能体排在最前，catalog 直接按这个顺序渲染 */
export function allAgentDefinitions(): AgentDefinition[] {
  return [DIRECT_AGENT, ...SUB_AGENTS];
}

export function findAgentDefinition(key: string): AgentDefinition | undefined {
  return allAgentDefinitions().find((agent) => agent.key === key);
}

/** supervisor 允许路由到的目标 key（assistant 自己不算，它走 direct 兜底） */
export function routableAgentKeys(): string[] {
  return SUB_AGENTS.map((agent) => agent.key);
}

export function hasRoutableAgents(): boolean {
  return SUB_AGENTS.length > 0;
}

/**
 * 能力清单文本：由 supervisor 的 system prompt 与对外 catalog 共用，
 * 保证「模型看到的能做什么」和「用户看到的能做什么」永远同源。
 */
export function buildCapabilityManifest(): string {
  const tools = listAgentToolCatalog();
  const lines = [
    '主智能体（direct）：' + DIRECT_AGENT.description,
    SUB_AGENTS.length === 0
      ? '子智能体：（当前没有注册任何子智能体）'
      : SUB_AGENTS.map((agent) => `子智能体 ${agent.key}：${agent.description}`).join('\n'),
    `可调用工具：${tools.map((tool) => `${tool.key}（${tool.title}）`).join('、') || '（无）'}`,
  ];
  return lines.join('\n');
}

/**
 * 启动期自检：智能体声明的工具必须都在工具注册表里。
 *
 * 工具 key 写错时，`buildAgentTools` 的收窄逻辑会**静默**把它过滤掉——
 * 模型于是「有工具却调不出来」，而日志里什么异常都没有。
 * 与其等到线上排查，不如在进程启动时直接炸掉。
 */
function assertToolKeysRegistered(agents: readonly AgentDefinition[]): void {
  const known = new Set(AGENT_TOOLS.map((tool) => tool.key));
  for (const agent of agents) {
    const missing = agent.toolKeys.filter((key) => !known.has(key));
    if (missing.length > 0) {
      throw new Error(`智能体 ${agent.key} 声明了未注册的工具：${missing.join('、')}`);
    }
  }
}

assertToolKeysRegistered(allAgentDefinitions());
