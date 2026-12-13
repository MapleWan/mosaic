import type { AgentToolItemDto, ToolKey } from '@maple/shared';
import {
  createLangChainTool,
  toolNameForKey,
  type AgentLangChainTool,
  type AgentToolDefinition,
} from './define-agent-tool.js';
import type { AgentToolContext } from './tool-context.js';
import { journalGetTodayTool } from './journal.tools.js';

/**
 * 工具注册表。
 *
 * 新增一个工具 = 写一个 `defineAgentTool({...})` + 把它塞进 `AGENT_TOOLS`，
 * catalog、模型可见的工具集、提案执行器都会自动跟上，主智能体本身不需要改。
 *
 * 本期只注册只读工具：`kind:'write'` 的分支（进 propose 而非直接执行）已经留好，
 * 但没有任何工具走它，审批链路只被单测覆盖。
 */
export const AGENT_TOOLS: readonly AgentToolDefinition[] = [journalGetTodayTool];

/** 按对外 key 或模型侧 name（点号换成下划线）查工具，找不到返回 undefined */
export function findAgentTool(keyOrName: string): AgentToolDefinition | undefined {
  return AGENT_TOOLS.find(
    (item) => item.key === keyOrName || toolNameForKey(item.key) === keyOrName,
  );
}

/** GET /api/agents/catalog 里的 tools 字段 */
export function listAgentToolCatalog(): AgentToolItemDto[] {
  return AGENT_TOOLS.map((item) => ({
    key: item.key as ToolKey,
    title: item.title,
    description: item.description,
    kind: item.kind,
  }));
}

/**
 * 装配本次 run 可以直接调用的工具集（`confirm:'none'`）。
 * `allowedKeys` 只做交集收窄，不会放宽门槛：即便传进一个 `confirm:'proposal'` 的 key，
 * 它依然不会进模型可见集合——那类工具只能由 proposal-executor 在用户批准后再跑。
 */
export function buildAgentTools(
  ctx: AgentToolContext,
  allowedKeys?: readonly string[],
): AgentLangChainTool[] {
  const wanted = allowedKeys ? new Set(allowedKeys) : null;
  return AGENT_TOOLS.filter(
    (item) => item.confirm === 'none' && (!wanted || wanted.has(item.key)),
  ).map((item) => createLangChainTool(item, ctx));
}
