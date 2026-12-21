import type { AgentToolItemDto, ToolKey } from '@maple/shared';
import {
  createLangChainTool,
  createProposalLangChainTool,
  toolNameForKey,
  type AgentLangChainTool,
  type AgentToolDefinition,
} from './define-agent-tool.js';
import type { AgentProposalCandidate, AgentToolContext } from './tool-context.js';
import {
  journalAddTodosTool,
  journalApplyTodoTemplateTool,
  journalCheckinTool,
  journalDeleteTodoTool,
  journalGetDayTool,
  journalGetTimelineTool,
  journalGetTodayTool,
  journalListTodoTemplatesTool,
  journalSaveEntryTool,
  journalUpdateTodoTool,
} from './journal.tools.js';
import { postsListActivityTool, postsListTool, postsReadContentTool, postsSearchTool } from './posts.tools.js';
import { notesListActivityTool, notesReadTool } from './notes.tools.js';
import { seriesReadTool } from './series.tools.js';
import { knowledgeSearchTool } from './knowledge.tools.js';

/**
 * 工具注册表。
 *
 * 新增一个工具 = 写一个 `defineAgentTool({...})` + 把它塞进 `AGENT_TOOLS`，
 * catalog、模型可见的工具集、提案执行器都会自动跟上，主智能体本身不需要改。
 *
 * 两类工具在这里分流：
 * - `confirm:'none'`（只读）：直接进模型可调用的集合；
 * - `confirm:'proposal'`（写）：只进「提案工具」集合，模型调用它们只会登记候选，
 *   真正执行要等用户点「批准执行」。
 */
export const AGENT_TOOLS: readonly AgentToolDefinition[] = [
  journalGetTodayTool,
  journalGetDayTool,
  journalGetTimelineTool,
  journalListTodoTemplatesTool,
  journalAddTodosTool,
  journalSaveEntryTool,
  journalUpdateTodoTool,
  journalDeleteTodoTool,
  journalCheckinTool,
  journalApplyTodoTemplateTool,
  postsListActivityTool,
  postsSearchTool,
  postsListTool,
  postsReadContentTool,
  notesListActivityTool,
  notesReadTool,
  seriesReadTool,
  knowledgeSearchTool,
];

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

/**
 * 装配「需要确认」的写工具。
 *
 * 这些工具模型可以调用，但调用只会把一条候选写操作交给 `collect`，
 * 由编排层落成提案记录；用户批准后才由 proposal-executor 真正执行。
 *
 * `allowedKeys` 同样是收窄：某个智能体只被授予了读工具，它就看不到任何写工具。
 */
export function buildProposalTools(
  ctx: AgentToolContext,
  allowedKeys: readonly string[] | undefined,
  collect: (candidate: AgentProposalCandidate) => void,
): AgentLangChainTool[] {
  const wanted = allowedKeys ? new Set(allowedKeys) : null;
  return AGENT_TOOLS.filter(
    (item) => item.confirm === 'proposal' && (!wanted || wanted.has(item.key)),
  ).map((item) => createProposalLangChainTool(item, ctx, collect));
}
