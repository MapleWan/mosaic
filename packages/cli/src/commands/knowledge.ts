/**
 * mosaic knowledge — 个人知识库检索（RAG）。
 *
 *   search  语义检索自己的文章 / 每日记录 / 便笺 / 记忆（服务端 userId 隔离，
 *           向量化不可用时降级关键词）。
 */
import { Command } from 'commander';
import {
  DEFAULT_KNOWLEDGE_SEARCH_LIMIT,
  MAX_KNOWLEDGE_QUERY_CHARS,
  MAX_KNOWLEDGE_SEARCH_ITEMS,
} from '@maple/shared';
import { getClient } from './common.js';
import { handleError } from '../util/errors.js';
import { formatTable } from '../util/table.js';
import { truncateLine } from '../util/format.js';
import { error, info, success } from '../util/terminal.js';

/** 来源类型中文标签 */
const SOURCE_LABELS: Record<string, string> = {
  post: '文章',
  journal: '日志',
  note: '便笺',
  memory: '记忆',
};

export const knowledgeCommand = new Command('knowledge')
  .description('个人知识库检索（文章 / 每日记录 / 便笺 / 记忆）')
  .addCommand(
    new Command('search')
      .description('按语义检索个人知识库')
      .requiredOption('--query <text>', '检索词（≤100 字符）')
      .option('--limit <n>', '返回条数上限（默认 6，最大 10）', Number.parseInt)
      .option('--source <sources...>', '收窄来源（post / journal / note / memory）')
      .option('--json', '以 JSON 输出')
      .action(async (opts) => {
        const query = String(opts.query).trim();
        if (!query) {
          error('检索词不能为空');
          process.exitCode = 1;
          return;
        }
        if (query.length > MAX_KNOWLEDGE_QUERY_CHARS) {
          error(
            `检索词过长：${query.length} 字符（上限 ${MAX_KNOWLEDGE_QUERY_CHARS}），请精简为一句自然语言`,
          );
          process.exitCode = 1;
          return;
        }

        const sources = normalizeSources(opts.source);
        if (sources === null) return;

        const limit =
          typeof opts.limit === 'number' && Number.isFinite(opts.limit)
            ? Math.min(Math.max(1, opts.limit), MAX_KNOWLEDGE_SEARCH_ITEMS)
            : DEFAULT_KNOWLEDGE_SEARCH_LIMIT;

        const bundle = getClient();
        if (!bundle) return;
        try {
          const result = await bundle.client.searchKnowledge(query, { limit, sources });
          if (opts.json) {
            info(JSON.stringify(result, null, 2));
            return;
          }
          info(
            `检索模式：${result.mode === 'semantic' ? '语义' : '关键词（降级）'}` +
              (result.degradedReason ? ` · ${result.degradedReason}` : ''),
          );
          if (result.items.length === 0) {
            success('没有匹配的知识条目');
            return;
          }
          info(
            formatTable(
              [
                { header: '来源', width: 6 },
                { header: '标题', width: 34 },
                { header: '评分', width: 6 },
                { header: '片段', width: 48 },
                '链接',
              ],
              result.items.map((item) => [
                SOURCE_LABELS[item.sourceType] ?? item.sourceType,
                truncateLine(item.title || '(无标题)', 34),
                item.score === null ? '-' : item.score.toFixed(3),
                truncateLine(item.snippet, 48),
                truncateLine(item.url, 30),
              ]),
            ),
          );
          info('');
          info(`命中 ${result.items.length} 条（完整片段与字段用 --json 查看）`);
        } catch (err) {
          handleError(err);
        }
      }),
  );

/** 来源参数归一化；未传返回 undefined，非法值输出错误并返回 null */
function normalizeSources(raw: string[] | undefined): string[] | undefined | null {
  const valid = ['post', 'journal', 'note', 'memory'] as const;
  if (!raw || raw.length === 0) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    const v = String(item).trim().toLowerCase();
    if (!(valid as readonly string[]).includes(v)) {
      error(`来源类型非法：${item}（可选：${valid.join(' / ')}）`);
      process.exitCode = 1;
      return null;
    }
    if (!out.includes(v)) out.push(v);
  }
  return out;
}
