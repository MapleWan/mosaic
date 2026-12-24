/**
 * AGENTS.md 托管块渲染：把规则正文 + 记忆精简索引拼成一段 Markdown。
 *
 * 预算护栏：AGENTS.md 会被 harness 注入到每次对话的系统上下文，
 * 体积过大会挤占 token。因此对总字节数设上限（RENDER_BUDGET_BYTES），
 * 超限时优先保留规则正文，记忆索引截断，并返回 warning 提示用户。
 */
import { RENDER_BUDGET_BYTES, type AssetDto } from '@maple/shared';

/** 渲染结果 */
export interface AgentsMdRenderResult {
  /** 托管块内正文 */
  content: string;
  /** 预算超限或降级时的告警（无则为 null） */
  warning: string | null;
  /** 实际字节数 */
  bytes: number;
}

/** 单条记忆索引的最大渲染长度（≈50 token，精简为标题行） */
const MEMORY_LINE_MAX = 120;

/**
 * 渲染 AGENTS.md 托管块内容。
 *
 * @param rules 生效规则（正文直接拼接）
 * @param memoryIndex 记忆条目（只渲染标题列表，精简）
 */
export function renderAgentsMd(
  rules: AssetDto[],
  memoryIndex: AssetDto[],
): AgentsMdRenderResult {
  const sections: string[] = [];

  sections.push(
    '> 本区块由 Mosaic 资产中枢同步生成，汇总个人规则与记忆索引，供 Agent 参考。',
  );

  // 规则正文
  if (rules.length > 0) {
    const ruleBlocks = rules.map((rule) => renderRule(rule));
    sections.push('## 规则', ruleBlocks.join('\n\n'));
  }

  // 记忆索引（仅标题）
  if (memoryIndex.length > 0) {
    const lines = memoryIndex.map((m) => renderMemoryLine(m));
    sections.push('## 记忆索引', lines.join('\n'));
  }

  let content = sections.join('\n\n').trim();
  let warning: string | null = null;

  let bytes = byteLength(content);
  if (bytes > RENDER_BUDGET_BYTES) {
    // 降级：记忆索引整体截断为提示，优先保留规则
    const trimmed = truncateToBudget(rules, content);
    content = trimmed.content;
    bytes = byteLength(content);
    warning =
      `AGENTS.md 渲染内容超出预算（${RENDER_BUDGET_BYTES} 字节），已截断记忆索引；` +
      '建议精简规则或减少同步的记忆条数。';
  }

  return { content, warning, bytes };
}

/* ------------------------------ 内部工具 ------------------------------ */

/** 渲染单条规则：三级标题 + 正文 */
function renderRule(rule: AssetDto): string {
  const title = rule.title?.trim() || '未命名规则';
  const body = rule.content.trim();
  const tags = rule.tags?.trim();
  const tagLine = tags ? `\n\n_标签：${tags}_` : '';
  return `### ${title}\n\n${body}${tagLine}`;
}

/** 渲染单条记忆索引行：精简为列表项（标题为主） */
function renderMemoryLine(memory: AssetDto): string {
  const rawTitle = memory.title?.trim();
  const source = rawTitle && rawTitle.length > 0 ? rawTitle : memory.content.trim();
  const category = memory.category ? `[${memory.category}]` : '';
  const scope = memory.scope === 'project' ? '(项目)' : '';
  let line = `- ${category}${scope} ${collapseWhitespace(source)}`.trim();
  if (line.length > MEMORY_LINE_MAX) {
    line = `${line.slice(0, MEMORY_LINE_MAX - 1)}…`;
  }
  return line;
}

/** 预算降级：丢弃记忆索引，仅保留规则；仍超限则按字节硬截断 */
function truncateToBudget(
  rules: AssetDto[],
  _full: string,
): { content: string } {
  const header =
    '> 本区块由 Mosaic 资产中枢同步生成，汇总个人规则与记忆索引，供 Agent 参考。';
  if (rules.length === 0) {
    return { content: header };
  }
  let content = `${header}\n\n## 规则\n\n${rules.map(renderRule).join('\n\n')}`.trim();
  if (byteLength(content) > RENDER_BUDGET_BYTES) {
    content = hardTruncate(content, RENDER_BUDGET_BYTES);
  }
  return { content };
}

/** 按字节硬截断，避免切碎多字节字符 */
function hardTruncate(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  const suffix = '\n\n…（内容超预算已截断）';
  const suffixBytes = encoder.encode(suffix).length;
  const budget = Math.max(0, maxBytes - suffixBytes);
  const bytes = encoder.encode(text);
  if (bytes.length <= budget) {
    return text;
  }
  // 逐字符累加直到接近预算，保证不切断 UTF-8 序列
  let result = '';
  let used = 0;
  for (const ch of text) {
    const chBytes = encoder.encode(ch).length;
    if (used + chBytes > budget) {
      break;
    }
    result += ch;
    used += chBytes;
  }
  return result + suffix;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ');
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
