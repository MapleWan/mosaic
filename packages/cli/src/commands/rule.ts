/**
 * mosaic rule — 规则资产管理命令组。
 *
 *   list     基于 sync 全量本地过滤（列表端点为 Session 专用）
 *   get      详情
 *   create   从本地 .md 文件创建
 *   update   从本地 .md 文件更新（服务端 PATCH 为双通道，PAT 可用）
 *   delete   删除
 *   push     按 .mosaic.json 元数据自动 create / update（首次推送回写 id）
 *   pull     下载到本地 .md + .mosaic.json
 *
 * 本地约定：规则 = 单个 .md 文件 + 同目录 .mosaic.json 元数据：
 *   my-rule.md
 *   .mosaic.json   { "id": "...", "type": "rule", "title": "...", "scope": "user", "tags": "a,b" }
 */
import { Command } from 'commander';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  ASSET_SCOPES,
  MAX_ASSET_CONTENT_LENGTH,
  MAX_MEMORY_TITLE_LENGTH,
  type AssetDto,
} from '@maple/shared';
import { getClient, normalizeTags, requireAnyField } from './common.js';
import { handleError } from '../util/errors.js';
import { metaFromAsset, readAssetMeta, writeAssetMeta, type AssetMeta } from '../util/asset-meta.js';
import { slugify } from '../util/slug.js';
import { formatTable } from '../util/table.js';
import { formatTime, shortId, truncateLine } from '../util/format.js';
import { error, info, prompt, success } from '../util/terminal.js';

/* ------------------------------ 本地文件工具 ------------------------------ */

/** 读取规则正文（utf8），失败时输出友好错误并返回 null */
function readRuleFile(filePath: string): string | null {
  const abs = path.resolve(filePath);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    error(`规则文件不存在或不是文件：${abs}`);
    process.exitCode = 1;
    return null;
  }
  try {
    return readFileSync(abs, 'utf8');
  } catch (err) {
    error(`无法读取文件 ${abs}：${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return null;
  }
}

/** 校验正文长度上限 */
function checkContentLength(content: string): boolean {
  if (content.length > MAX_ASSET_CONTENT_LENGTH) {
    error(`正文超长：${content.length} 字符（上限 ${MAX_ASSET_CONTENT_LENGTH}），请精简`);
    process.exitCode = 1;
    return false;
  }
  return true;
}

/** 列表 / 检索的精简 JSON 视图 */
function liteRule(a: AssetDto) {
  return {
    id: a.id,
    title: a.title,
    scope: a.scope,
    status: a.status,
    version: a.currentVersion,
    tags: a.tags,
    updatedAt: a.updatedAt,
  };
}

/* ------------------------------ 命令组 ------------------------------ */

export const ruleCommand = new Command('rule')
  .description('规则资产管理（本地 .md ↔ 云端资产）')
  .addCommand(
    new Command('list')
      .description('列出 active 规则')
      .option('--scope <scope>', '按范围过滤（user / project）')
      .option('--limit <n>', '返回条数上限', Number.parseInt)
      .option('--json', '以 JSON 输出')
      .action(async (opts) => {
        if (opts.scope && !(ASSET_SCOPES as readonly string[]).includes(opts.scope)) {
          error(`scope 取值非法：${opts.scope}（可选：${ASSET_SCOPES.join(' / ')}）`);
          process.exitCode = 1;
          return;
        }
        const bundle = getClient();
        if (!bundle) return;
        try {
          const items = await bundle.client.listAssets('rule', {
            scope: opts.scope,
            limit: opts.limit,
          });
          if (opts.json) {
            info(JSON.stringify({ items: items.map(liteRule) }, null, 2));
            return;
          }
          if (items.length === 0) {
            success('没有符合条件的 active 规则');
            return;
          }
          info(
            formatTable(
              [
                { header: 'ID', width: 8 },
                { header: '标题', width: 44 },
                { header: '范围', width: 8 },
                { header: '版本', width: 5 },
                '更新时间',
              ],
              items.map((a) => [
                shortId(a.id),
                truncateLine(a.title || '(无标题)', 44),
                a.scope,
                `v${a.currentVersion}`,
                formatTime(a.updatedAt),
              ]),
            ),
          );
          info('');
          info(`共 ${items.length} 条`);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('get')
      .description('查看规则详情')
      .argument('<id>', '规则 ID')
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
          printRuleDetail(asset);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('create')
      .description('从本地 .md 文件创建规则')
      .requiredOption('--file <path>', '规则 Markdown 文件路径')
      .option('--title <text>', '标题（缺省取文件名）')
      .option('--scope <scope>', '范围（user / project，默认 user）')
      .option('--tags <tags>', '逗号分隔标签')
      .action(async (opts) => {
        if (opts.scope && !(ASSET_SCOPES as readonly string[]).includes(opts.scope)) {
          error(`scope 取值非法：${opts.scope}`);
          process.exitCode = 1;
          return;
        }
        const content = readRuleFile(opts.file);
        if (content === null) return;
        if (!content.trim()) {
          error('规则文件内容为空');
          process.exitCode = 1;
          return;
        }
        if (!checkContentLength(content)) return;

        const title = opts.title?.trim() || path.basename(opts.file).replace(/\.md$/i, '');
        if (title.length > MAX_MEMORY_TITLE_LENGTH) {
          error(`标题超长（上限 ${MAX_MEMORY_TITLE_LENGTH} 字符）`);
          process.exitCode = 1;
          return;
        }
        const bundle = getClient();
        if (!bundle) return;
        try {
          const asset = await bundle.client.createAsset({
            type: 'rule',
            title,
            content,
            scope: opts.scope,
            tags: normalizeTags(opts.tags),
            sourceHarness: 'cli',
          });
          success(`已创建规则 ${shortId(asset.id)}（v${asset.currentVersion}）`);
          // 回写 .mosaic.json，方便后续 push 直接走 update
          const dir = path.dirname(path.resolve(opts.file));
          writeAssetMeta(dir, metaFromAsset('rule', asset));
          info(`已写入元数据：${path.join(dir, '.mosaic.json')}`);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('update')
      .description('用本地 .md 文件更新规则内容')
      .argument('<id>', '规则 ID')
      .requiredOption('--file <path>', '规则 Markdown 文件路径')
      .option('--title <text>', '新标题')
      .option('--change-note <text>', '变更备注')
      .action(async (id: string, opts) => {
        const content = readRuleFile(opts.file);
        if (content === null) return;
        if (!content.trim()) {
          error('规则文件内容为空');
          process.exitCode = 1;
          return;
        }
        if (!checkContentLength(content)) return;
        if (!requireAnyField({ file: opts.file }, 'mosaic rule update <id> --file <path.md>')) {
          return;
        }
        const bundle = getClient();
        if (!bundle) return;
        try {
          const asset = await bundle.client.updateAsset(id, {
            content,
            title: opts.title,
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
      .description('删除规则（不可恢复）')
      .argument('<id>', '规则 ID')
      .option('--yes', '跳过确认直接删除')
      .action(async (id: string, opts: { yes?: boolean }) => {
        if (!opts.yes) {
          const answer = await prompt(`确认删除规则 ${shortId(id)}？此操作不可恢复 (y/N)`, 'n');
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
    new Command('push')
      .description('推送本地规则（按 .mosaic.json 自动创建或更新）')
      .argument('<path>', '规则 .md 文件路径（元数据取同目录 .mosaic.json）')
      .option('--title <text>', '覆盖标题（仅创建时生效，更新以 --title 优先）')
      .option('--scope <scope>', '覆盖范围（仅创建时生效）')
      .option('--tags <tags>', '覆盖标签（仅创建时生效）')
      .option('--change-note <text>', '更新时的变更备注')
      .action(async (filePath: string, opts) => {
        const absFile = path.resolve(filePath);
        const content = readRuleFile(absFile);
        if (content === null) return;
        if (!content.trim()) {
          error('规则文件内容为空');
          process.exitCode = 1;
          return;
        }
        if (!checkContentLength(content)) return;

        const dir = path.dirname(absFile);
        const meta = readAssetMeta(dir);
        const bundle = getClient();
        if (!bundle) return;

        try {
          if (meta?.id) {
            // —— 更新路径 ——
            const asset = await bundle.client.updateAsset(meta.id, {
              content,
              title: opts.title,
              changeNote: opts.changeNote,
            });
            writeAssetMeta(
              dir,
              metaFromAsset('rule', { ...asset, tags: asset.tags || meta.tags || '' }),
            );
            success(`已更新规则 ${shortId(asset.id)} → v${asset.currentVersion}`);
          } else {
            // —— 创建路径 ——
            const title =
              opts.title?.trim() ||
              meta?.title?.trim() ||
              path.basename(absFile).replace(/\.md$/i, '');
            const asset = await bundle.client.createAsset({
              type: 'rule',
              title,
              content,
              scope: opts.scope ?? meta?.scope,
              tags: normalizeTags(opts.tags ?? meta?.tags),
              sourceHarness: 'cli',
            });
            const nextMeta: AssetMeta = meta ?? { type: 'rule', title };
            writeAssetMeta(dir, {
              ...nextMeta,
              ...metaFromAsset('rule', asset),
              // 保留本地原有、且 metaFromAsset 未覆盖的字段
              category: meta?.category,
            });
            success(`已创建规则 ${shortId(asset.id)}（v${asset.currentVersion}）`);
          }
          info(`元数据：${path.join(dir, '.mosaic.json')}`);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('pull')
      .description('下载规则到本地（.md + .mosaic.json）')
      .argument('<id>', '规则 ID')
      .argument('[path]', '目标 .md 文件或目录（缺省写当前目录 <slug>.md）')
      .action(async (id: string, target: string | undefined) => {
        const bundle = getClient();
        if (!bundle) return;
        try {
          const asset = await bundle.client.getAsset(id);
          let outFile: string;
          if (!target) {
            outFile = path.resolve(`${slugify(asset.title || asset.id, 'rule')}.md`);
          } else if (existsSync(target) && statSync(target).isDirectory()) {
            outFile = path.join(path.resolve(target), `${slugify(asset.title || asset.id, 'rule')}.md`);
          } else {
            outFile = path.resolve(target);
          }
          writeFileSync(outFile, asset.content, 'utf8');
          writeAssetMeta(path.dirname(outFile), metaFromAsset('rule', asset));
          success(`已下载：${outFile}`);
          info(`元数据：${path.join(path.dirname(outFile), '.mosaic.json')}`);
        } catch (err) {
          handleError(err);
        }
      }),
  );

/* ------------------------------ 详情打印 ------------------------------ */

const DETAIL_BODY_MAX = 1600;

function printRuleDetail(asset: AssetDto): void {
  info(`ID：${asset.id}`);
  info(`标题：${asset.title || '(无标题)'}`);
  info(`状态：${asset.status} · 范围：${asset.scope} · 版本：v${asset.currentVersion}`);
  info(`更新：${formatTime(asset.updatedAt)}`);
  if (asset.tags) info(`标签：${asset.tags}`);
  if (asset.projectAnchorName) info(`项目：${asset.projectAnchorName}`);
  if (asset.sourceUrl) info(`来源：${asset.sourceUrl}`);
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
