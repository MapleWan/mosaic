import { ASSISTANT_DEFINITION } from './assistant/assistant.agent.js';
import { listAgentToolCatalog } from '../tools/registry.js';
import type { AgentDefinition } from './types.js';

/**
 * 智能体注册表。
 *
 * 一期只有主智能体，`SUB_AGENTS` 是空的 —— 这不是占位摆设：`intake` / `supervisor`
 * 两个节点都是先问「注册表里有没有可路由的子智能体」，空就直接走 direct。
 * 等到接入第一个子智能体时，编排图的代码一行都不用动（单测里注册一个假智能体即可证明）。
 */
export const SUB_AGENTS: readonly AgentDefinition[] = [];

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
