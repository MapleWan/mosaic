/**
 * mosaic memory — 个人记忆资产管理命令组。
 *
 *   list     基于 sync 全量本地过滤（GET /assets/memories 分页端点为 Session
 *            专用，PAT 不可达；active 资产已足够列表用途）
 *   get      详情（GET /assets/:id）
 *   create   捕获闭环创建（POST /assets/memories：密钥检测→提炼→去重→pending）
 *   update   更新（PATCH /assets/:id；服务端双通道，PAT 可用）
 *   delete   删除（DELETE /assets/:id；双通道，PAT 可用）
 *   search   语义检索（GET /assets/memories/search，向量化不可用时降级关键词）
 */
import { Command } from 'commander';
import {
  ASSET_SCOPES,
  MAX_MEMORY_RAW_INPUT_LENGTH,
  MAX_MEMORY_SEARCH_LIMIT,
  MAX_MEMORY_TITLE_LENGTH,
  MEMORY_CATEGORIES,
  type AssetDto,
} from '@maple/shared';
import { getClient, normalizeTags, requireAnyField } from './common.js';
import { handleError } from '../util/errors.js';
import { formatTable } from '../util/table.js';
import { formatTime, shortId, truncateLine } from '../util/format.js';
import { error, info, prompt, success } from '../util/terminal.js';

/* ------------------------------ 选项校验 ------------------------------ */

function checkScope(scope: string | undefined): boolean {
  if (scope && !(ASSET_SCOPES as readonly string[]).includes(scope)) {
    error(`scope 取值非法：${scope}（可选：${ASSET_SCOPES.join(' / ')}）`);
    process.exitCode = 1;
    return false;
  }
  return true;
}

function checkCategory(category: string | undefined): boolean {
  if (category && !(MEMORY_CATEGORIES as readonly string[]).includes(category)) {
    error(`category 取值非法：${category}（可选：${MEMORY_CATEGORIES.join(' / ')}）`);
    process.exitCode = 1;
    return false;
  }
  return true;
}

/** 列表 / 检索的精简 JSON 视图 */
function liteMemory(a: AssetDto) {
  return {
    id: a.id,
    title: a.title,
    category: a.category,
    scope: a.scope,
    status: a.status,
    version: a.currentVersion,
    tags: a.tags,
    updatedAt: a.updatedAt,
  };
}

/* ------------------------------ 命令组 ------------------------------ */

export const memoryCommand = new Command('memory')
  .description('个人记忆资产管理（捕获 / 检索 / 维护）')
  .addCommand(
    new Command('list')
      .description('列出 active 记忆')
      .option('--scope <scope>', '按范围过滤（user / project）')
      .option('--category <category>', '按类别过滤（preference / fact / lesson）')
      .option('--limit <n>', '返回条数上限', Number.parseInt)
      .option('--json', '以 JSON 输出')
      .action(async (opts) => {
        if (!checkScope(opts.scope) || !checkCategory(opts.category)) return;
        const bundle = getClient();
        if (!bundle) return;
        try {
          const items = await bundle.client.listAssets('memory', {
            scope: opts.scope,
            category: opts.category,
            limit: opts.limit,
          });
          if (opts.json) {
            info(JSON.stringify({ items: items.map(liteMemory) }, null, 2));
            return;
          }
          if (items.length === 0) {
            success('没有符合条件的 active 记忆');
            return;
          }
          info(
            formatTable(
              [
                { header: 'ID', width: 8 },
                { header: '标题', width: 36 },
                { header: '类别', width: 11 },
                { header: '范围', width: 8 },
                { header: '版本', width: 5 },
                '更新时间',
              ],
              items.map((a) => [
                shortId(a.id),
                truncateLine(a.title || '(无标题)', 36),
                a.category ?? '-',
                a.scope,
                `v${a.currentVersion}`,
                formatTime(a.updatedAt),
              ]),
            ),
          );
          info('');
          info(`共 ${items.length} 条（sync 全量过滤；待确认条目请到 Web 收件箱查看）`);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('get')
      .description('查看记忆详情')
      .argument('<id>', '记忆 ID')
      .option('--json', '以 JSON 输出')
      .action(async (id: string, opts: { json?: boolean }) => {
        const bundle = getClient();
        if (!bundle) return;
        try {
          const asset = await bundle.client.getAsset(id);
          if (opts.json) {
            info(JSON.stringify(asset, null, 2));
            return;
          }
          printDetail(asset);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('create')
      .description('捕获一条记忆（走服务端完整捕获闭环）')
      .requiredOption('--content <text>', '记忆正文')
      .option('--title <text>', '标题（缺省由服务端提炼）')
      .option('--category <category>', '类别（preference / fact / lesson）')
      .option('--scope <scope>', '范围（user / project，默认 user）')
      .option('--tags <tags>', '逗号分隔标签')
      .option('--project <fingerprint>', '项目锚点指纹（项目级记忆）')
      .action(async (opts) => {
        if (!checkCategory(opts.category) || !checkScope(opts.scope)) return;
        const content = String(opts.content).trim();
        if (!content) {
          error('记忆正文不能为空');
          process.exitCode = 1;
          return;
        }
        if (content.length > MAX_MEMORY_RAW_INPUT_LENGTH) {
          error(
            `记忆正文超长：${content.length} 字符（上限 ${MAX_MEMORY_RAW_INPUT_LENGTH}），请精简`,
          );
          process.exitCode = 1;
          return;
        }
        const bundle = getClient();
        if (!bundle) return;
        try {
          const result = await bundle.client.createMemory({
            content,
            category: opts.category,
            scope: opts.scope,
            projectFingerprint: opts.project,
            harness: 'cli',
          });
          if (result.merged) {
            success(
              `已合并进既有记忆（语义相似度 ${(result.similarity ?? 0).toFixed(2)}）：${shortId(result.id)}`,
            );
            info('未新增条目，可在 Web 端查看既有记忆。');
          } else {
            success(
              `已捕获记忆 ${shortId(result.id)} · status=${result.status}` +
                `${result.refined ? ' · 已由 LLM 提炼' : ' · 提炼失败，原样入库'}`,
            );
            info('该记忆进入待审收件箱，确认后才会生效与同步。');
          }
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('update')
      .description('更新记忆字段（内容变更会落新版本快照）')
      .argument('<id>', '记忆 ID')
      .option('--title <text>', '新标题')
      .option('--content <text>', '新正文')
      .option('--tags <tags>', '逗号分隔标签（整体替换）')
      .option('--change-note <text>', '变更备注')
      .action(async (id: string, opts) => {
        if (
          !requireAnyField(
            { title: opts.title, content: opts.content, tags: opts.tags },
            'mosaic memory update <id> --title <t> | --content <text> | --tags <a,b>',
          )
        ) {
          return;
        }
        if (typeof opts.title === 'string' && opts.title.trim().length > MAX_MEMORY_TITLE_LENGTH) {
          error(`标题超长（上限 ${MAX_MEMORY_TITLE_LENGTH} 字符）`);
          process.exitCode = 1;
          return;
        }
        const bundle = getClient();
        if (!bundle) return;
        try {
          const asset = await bundle.client.updateAsset(id, {
            title: opts.title,
            content: opts.content,
            tags: normalizeTags(opts.tags),
            changeNote: opts.changeNote,
          });
          success(`已更新为 v${asset.currentVersion}：${shortId(asset.id)}`);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('delete')
      .description('删除记忆（不可恢复）')
      .argument('<id>', '记忆 ID')
      .option('--yes', '跳过确认直接删除')
      .action(async (id: string, opts: { yes?: boolean }) => {
        if (!opts.yes) {
          const answer = await prompt(`确认删除记忆 ${shortId(id)}？此操作不可恢复 (y/N)`, 'n');
          if (!/^y(es)?$/i.test(answer.trim())) {
            info('已取消');
            return;
          }
        }
        const bundle = getClient();
        if (!bundle) return;
        try {
          await bundle.client.deleteAsset(id);
          success(`已删除：${shortId(id)}`);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('search')
      .description('按语义检索 active 记忆')
      .requiredOption('--query <text>', '检索词')
      .option('--limit <n>', '返回条数上限（默认 10，最大 30）', Number.parseInt)
      .option('--category <category>', '按类别过滤（preference / fact / lesson）')
      .option('--scope <scope>', '按范围过滤（user / project）')
      .option('--json', '以 JSON 输出')
      .action(async (opts) => {
        if (!checkCategory(opts.category) || !checkScope(opts.scope)) return;
        const query = String(opts.query).trim();
        if (!query) {
          error('检索词不能为空');
          process.exitCode = 1;
          return;
        }
        if (query.length > 200) {
          error('检索词过长（上限 200 字符），请精简');
          process.exitCode = 1;
          return;
        }
        const limit =
          typeof opts.limit === 'number' && Number.isFinite(opts.limit)
            ? Math.min(Math.max(1, opts.limit), MAX_MEMORY_SEARCH_LIMIT)
            : undefined;
        const bundle = getClient();
        if (!bundle) return;
        try {
          const result = await bundle.client.searchMemories(query, {
            limit,
            category: opts.category,
            scope: opts.scope,
          });
          if (opts.json) {
            info(JSON.stringify(result, null, 2));
            return;
          }
          info(
            `检索模式：${result.mode === 'semantic' ? '语义' : '关键词（降级）'}` +
              (result.degradedReason ? ` · ${result.degradedReason}` : ''),
          );
          if (result.items.length === 0) {
            success('没有匹配的记忆');
            return;
          }
          info(
            formatTable(
              [
                { header: 'ID', width: 8 },
                { header: '标题', width: 40 },
                { header: '类别', width: 11 },
                '范围',
              ],
              result.items.map((item) => [
                shortId(item.id),
                truncateLine(item.title || '(无标题)', 40),
                item.category ?? '-',
                item.scope,
              ]),
            ),
          );
          info('');
          info(`命中 ${result.items.length} 条（完整 ID 用 mosaic memory get <id> --json 查看）`);
        } catch (err) {
          handleError(err);
        }
      }),
  );

/* ------------------------------ 详情打印 ------------------------------ */

/** 详情正文在人读模式下的截断长度 */
const DETAIL_BODY_MAX = 1600;

function printDetail(asset: AssetDto): void {
  info(`ID：${asset.id}`);
  info(`标题：${asset.title || '(无标题)'}`);
  info(`状态：${asset.status} · 范围：${asset.scope} · 类别：${asset.category ?? '-'}`);
  info(`版本：v${asset.currentVersion} · 更新：${formatTime(asset.updatedAt)}`);
  if (asset.tags) info(`标签：${asset.tags}`);
  if (asset.projectAnchorName) info(`项目：${asset.projectAnchorName}`);
  if (asset.sourceUrl) info(`来源：${asset.sourceUrl}`);
  if (asset.authorName) info(`作者：${asset.authorName}`);
  info('');
  const body = asset.content;
  if (body.length > DETAIL_BODY_MAX) {
    info(body.slice(0, DETAIL_BODY_MAX));
    info('');
    info(`（正文共 ${body.length} 字符，已截断——用 --json 查看全文）`);
  } else {
    info(body);
  }
}
