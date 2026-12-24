/**
 * mosaic skill — 技能资产管理命令组（含版本历史与回滚）。
 *
 *   list      基于 sync 全量本地过滤
 *   get       详情（含附属文件清单）
 *   create    从本地技能目录或 zip 创建（SKILL.md + 附属文件一次创建，目录模式回写 .mosaic.json）
 *   update    用本地目录或 zip 更新内容与附属文件（整体替换语义）
 *   delete    删除
 *   push      传入目录或 zip，按 .mosaic.json 自动 create / update
 *   pull      下载为本地技能目录
 *   versions  版本历史分页
 *   diff      两版本正文行级对比（v2 缺省为当前版本）
 *   rollback  回滚到指定版本（回滚前自动快照，始终可撤销）
 *
 * 本地目录 / zip 约定见 util/skill-dir.ts 与 util/skill-archive.ts：
 *   my-skill/SKILL.md + my-skill/scripts/… + my-skill/.mosaic.json
 * 一次只上传一个技能（zip 内必须恰好一个 SKILL.md）。
 */
import { Command } from 'commander';
import path from 'node:path';
import {
  ASSET_SCOPES,
  MAX_MEMORY_TITLE_LENGTH,
  type AssetDto,
  type AssetRevisionDetailDto,
} from '@maple/shared';
import { getClient, normalizeTags } from './common.js';
import { handleError } from '../util/errors.js';
import { writeSkillDir } from '../util/skill-dir.js';
import {
  readSkillSource,
  resolveSourceOption,
  SkillArchiveError,
  SkillDirError,
  SkillSourceError,
  type SkillSourceContents,
} from '../util/skill-source.js';
import { metaFromAsset, writeAssetMeta, type AssetMeta } from '../util/asset-meta.js';
import { renderDiff } from '../util/diff.js';
import { slugify } from '../util/slug.js';
import { formatTable } from '../util/table.js';
import { formatTime, shortId, truncateLine } from '../util/format.js';
import { error, info, prompt, success } from '../util/terminal.js';

/* ------------------------------ 本地来源工具 ------------------------------ */

/**
 * 读取技能来源（目录或 zip）；领域错误已带友好中文，统一在此捕获后 return。
 */
function loadSkill(sourcePath: string): SkillSourceContents | null {
  try {
    return readSkillSource(sourcePath);
  } catch (err) {
    if (err instanceof SkillSourceError || err instanceof SkillDirError || err instanceof SkillArchiveError) {
      error(err.message);
    } else {
      error(err instanceof Error ? err.message : String(err));
    }
    process.exitCode = 1;
    return null;
  }
}

/** 解析 create / update 的 --dir / --zip 选项并加载；失败返回 null */
function loadSkillByOptions(opts: { dir?: string; zip?: string }): SkillSourceContents | null {
  let source: string;
  try {
    source = resolveSourceOption(opts);
  } catch (err) {
    error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return null;
  }
  return loadSkill(source);
}

/** 缺省标题优先级：--title > .mosaic.json title > 目录名 / zip 根目录名 */
function resolveTitle(rawTitle: string | undefined, loaded: SkillSourceContents): string | null {
  const title = rawTitle?.trim() || loaded.meta?.title?.trim() || loaded.sourceName;
  if (title.length > MAX_MEMORY_TITLE_LENGTH) {
    error(`标题超长（上限 ${MAX_MEMORY_TITLE_LENGTH} 字符）`);
    process.exitCode = 1;
    return null;
  }
  return title;
}

/** 目录模式回写 .mosaic.json；zip 模式无法回写压缩包内部，仅提示 */
function persistMeta(loaded: SkillSourceContents, meta: AssetMeta): void {
  if (loaded.dirPath) {
    writeAssetMeta(loaded.dirPath, meta);
    info(`元数据：${path.join(loaded.dirPath, '.mosaic.json')}`);
  } else {
    info('提示：来源为 zip，未回写 .mosaic.json（重复更新请用 skill update <id> --zip 或解压后操作）');
  }
}

/** 版本参数解析（服务端 ParseIntPipe 要求正整数） */
function parseVersion(raw: string): number | null {
  const v = Number.parseInt(raw, 10);
  if (!Number.isFinite(v) || v < 1 || String(v) !== raw.trim()) {
    error(`版本号非法：${raw}（需为正整数）`);
    process.exitCode = 1;
    return null;
  }
  return v;
}

/** 列表的精简 JSON 视图 */
function liteSkill(a: AssetDto) {
  return {
    id: a.id,
    title: a.title,
    scope: a.scope,
    status: a.status,
    version: a.currentVersion,
    tags: a.tags,
    files: (a.files ?? []).length,
    updatedAt: a.updatedAt,
  };
}

/** 解析版本号选项（--json） */
interface JsonOption {
  json?: boolean;
}

/* ------------------------------ 命令组 ------------------------------ */

export const skillCommand = new Command('skill')
  .description('技能资产管理（目录读写 / 版本历史 / diff / 回滚）')
  .addCommand(
    new Command('list')
      .description('列出 active 技能')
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
          const items = await bundle.client.listAssets('skill', {
            scope: opts.scope,
            limit: opts.limit,
          });
          if (opts.json) {
            info(JSON.stringify({ items: items.map(liteSkill) }, null, 2));
            return;
          }
          if (items.length === 0) {
            success('没有符合条件的 active 技能');
            return;
          }
          info(
            formatTable(
              [
                { header: 'ID', width: 8 },
                { header: '标题', width: 36 },
                { header: '范围', width: 8 },
                { header: '版本', width: 5 },
                { header: '文件', width: 5 },
                '更新时间',
              ],
              items.map((a) => [
                shortId(a.id),
                truncateLine(a.title || '(无标题)', 36),
                a.scope,
                `v${a.currentVersion}`,
                String((a.files ?? []).length),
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
      .description('查看技能详情（含附属文件清单）')
      .argument('<id>', '技能 ID')
      .option('--json', '以 JSON 输出')
      .action(async (id: string, opts: JsonOption) => {
        const bundle = getClient();
        if (!bundle) return;
        try {
          const asset = await bundle.client.getAsset(id);
          if (opts.json) {
            info(JSON.stringify(asset, null, 2));
            return;
          }
          printSkillDetail(asset);
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('create')
      .description('从本地技能目录或 zip 创建（主体与附属文件一次创建）')
      .option('--dir <path>', '技能目录（内含 SKILL.md），与 --zip 二选一')
      .option('--zip <path>', '技能 zip 压缩包路径，与 --dir 二选一')
      .option('--title <text>', '标题（缺省取 .mosaic.json 或目录名 / zip 根目录名）')
      .option('--scope <scope>', '范围（user / project，默认 user）')
      .option('--tags <tags>', '逗号分隔标签')
      .action(async (opts) => {
        if (opts.scope && !(ASSET_SCOPES as readonly string[]).includes(opts.scope)) {
          error(`scope 取值非法：${opts.scope}`);
          process.exitCode = 1;
          return;
        }
        const loaded = loadSkillByOptions(opts);
        if (!loaded) return;

        const title = resolveTitle(opts.title, loaded);
        if (title === null) return;

        const bundle = getClient();
        if (!bundle) return;
        try {
          // 主体与附属文件同事务原子创建，初始快照即包含完整文件树
          const asset = await bundle.client.createAsset({
            type: 'skill',
            title,
            content: loaded.content,
            scope: opts.scope ?? loaded.meta?.scope,
            tags: normalizeTags(opts.tags ?? loaded.meta?.tags),
            sourceHarness: 'cli',
            sourceUrl: loaded.meta?.sourceUrl,
            generationMethod: loaded.meta?.generationMethod,
            authorName: loaded.meta?.authorName,
            authorUrl: loaded.meta?.authorUrl,
            files: loaded.files.length > 0 ? loaded.files : undefined,
          });

          persistMeta(loaded, { ...(loaded.meta ?? { type: 'skill', title }), ...metaFromAsset('skill', asset) });

          success(
            `已创建技能 ${shortId(asset.id)}（v${asset.currentVersion}）` +
              ` · 附属文件 ${loaded.files.length} 个`,
          );
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('update')
      .description('用本地技能目录或 zip 更新（内容 + 附属文件整体替换）')
      .argument('<id>', '技能 ID')
      .option('--dir <path>', '技能目录（内含 SKILL.md），与 --zip 二选一')
      .option('--zip <path>', '技能 zip 压缩包路径，与 --dir 二选一')
      .option('--title <text>', '新标题')
      .option('--change-note <text>', '变更备注')
      .action(async (id: string, opts) => {
        const loaded = loadSkillByOptions(opts);
        if (!loaded) return;
        const bundle = getClient();
        if (!bundle) return;
        try {
          // 1. 内容（落新版本快照）
          const asset = await bundle.client.updateAsset(id, {
            content: loaded.content,
            title: opts.title,
            changeNote: opts.changeNote,
          });
          // 2. 附属文件整体替换（空数组 = 清空云端多余文件）
          await bundle.client.replaceFiles(id, loaded.files);
          success(
            `已更新 ${shortId(id)} → v${asset.currentVersion} · 附属文件 ${loaded.files.length} 个（整体替换）`,
          );
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('delete')
      .description('删除技能（不可恢复）')
      .argument('<id>', '技能 ID')
      .option('--yes', '跳过确认直接删除')
      .action(async (id: string, opts: { yes?: boolean }) => {
        if (!opts.yes) {
          const answer = await prompt(`确认删除技能 ${shortId(id)}？此操作不可恢复 (y/N)`, 'n');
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
      .description('推送本地技能目录或 zip（按 .mosaic.json 自动创建或更新）')
      .argument('<source>', '技能目录或 .zip 压缩包路径')
      .option('--title <text>', '覆盖标题（仅创建时生效）')
      .option('--scope <scope>', '覆盖范围（仅创建时生效）')
      .option('--tags <tags>', '覆盖标签（仅创建时生效）')
      .option('--change-note <text>', '更新时的变更备注')
      .action(async (source: string, opts) => {
        const loaded = loadSkill(source);
        if (!loaded) return;

        const meta = loaded.meta;
        const bundle = getClient();
        if (!bundle) return;

        try {
          if (meta?.id) {
            // —— 更新路径 ——
            const asset = await bundle.client.updateAsset(meta.id, {
              content: loaded.content,
              title: opts.title,
              changeNote: opts.changeNote,
            });
            await bundle.client.replaceFiles(meta.id, loaded.files);
            persistMeta(loaded, metaFromAsset('skill', asset));
            success(`已更新技能 ${shortId(meta.id)} → v${asset.currentVersion}`);
          } else {
            // —— 创建路径：主体与附属文件一次原子创建 ——
            const title = resolveTitle(opts.title, loaded);
            if (title === null) return;
            const asset = await bundle.client.createAsset({
              type: 'skill',
              title,
              content: loaded.content,
              scope: opts.scope ?? loaded.meta?.scope,
              tags: normalizeTags(opts.tags ?? loaded.meta?.tags),
              sourceHarness: 'cli',
              sourceUrl: loaded.meta?.sourceUrl,
              generationMethod: loaded.meta?.generationMethod,
              authorName: loaded.meta?.authorName,
              authorUrl: loaded.meta?.authorUrl,
              files: loaded.files.length > 0 ? loaded.files : undefined,
            });
            const nextMeta: AssetMeta = loaded.meta ?? { type: 'skill', title };
            persistMeta(loaded, { ...nextMeta, ...metaFromAsset('skill', asset) });
            success(
              `已创建技能 ${shortId(asset.id)}（v${asset.currentVersion}）` +
                ` · 附属文件 ${loaded.files.length} 个`,
            );
          }
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('pull')
      .description('下载技能为本地目录（SKILL.md + 附属文件 + .mosaic.json）')
      .argument('<id>', '技能 ID')
      .argument('[dir]', '目标目录（缺省 ./<slug>/）')
      .action(async (id: string, target: string | undefined) => {
        const bundle = getClient();
        if (!bundle) return;
        try {
          const asset = await bundle.client.getAsset(id);
          const dirAbs = path.resolve(
            target ?? slugify(asset.title || asset.id, 'skill'),
          );
          writeSkillDir(dirAbs, {
            content: asset.content,
            files: asset.files ?? [],
            meta: metaFromAsset('skill', asset),
          });
          success(`已下载到 ${dirAbs}`);
          info(
            `SKILL.md + 附属文件 ${(asset.files ?? []).length} 个 · 元数据 ${path.join(dirAbs, '.mosaic.json')}`,
          );
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('versions')
      .description('查看技能版本历史')
      .argument('<id>', '技能 ID')
      .option('--page <n>', '页码（默认 1）', Number.parseInt)
      .option('--json', '以 JSON 输出')
      .action(async (id: string, opts: JsonOption & { page?: number }) => {
        const bundle = getClient();
        if (!bundle) return;
        try {
          const page = Math.max(1, opts.page ?? 1);
          const result = await bundle.client.listRevisions(id, page, 50);
          if (opts.json) {
            info(JSON.stringify(result, null, 2));
            return;
          }
          if (result.items.length === 0) {
            success('暂无版本记录');
            return;
          }
          info(
            formatTable(
              [
                { header: '版本', width: 6 },
                { header: '标题', width: 34 },
                { header: '备注', width: 28 },
                { header: '操作者', width: 10 },
                '时间',
              ],
              result.items.map((r) => [
                `v${r.version}`,
                truncateLine(r.title || '-', 34),
                truncateLine(r.changeNote ?? '-', 28),
                truncateLine(r.changedBy, 10),
                formatTime(r.createdAt),
              ]),
            ),
          );
          info('');
          info(
            `第 ${result.page}/${result.totalPages} 页 · 共 ${result.total} 条` +
              (result.totalPages > 1 ? '（--page 翻页）' : ''),
          );
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('diff')
      .description('对比技能两个版本的正文（v2 缺省为当前版本）')
      .argument('<id>', '技能 ID')
      .argument('<v1>', '旧版本号')
      .argument('[v2]', '新版本号（缺省当前版本）')
      .action(async (id: string, v1Raw: string, v2Raw: string | undefined) => {
        const v1 = parseVersion(v1Raw);
        if (v1 === null) return;

        const bundle = getClient();
        if (!bundle) return;
        try {
          // v2 缺省：取当前版本号
          let v2: number;
          if (v2Raw !== undefined) {
            const parsed = parseVersion(v2Raw);
            if (parsed === null) return;
            v2 = parsed;
          } else {
            v2 = (await bundle.client.getAsset(id)).currentVersion;
          }

          const rev1 = await bundle.client.getRevision(id, v1);
          const rev2 =
            v2 === v1 ? rev1 : await bundle.client.getRevision(id, v2);

          if (v1 === v2) {
            info('v1 与 v2 相同，无差异');
            return;
          }

          const diff = renderDiff(rev1.content, rev2.content, {
            v1Label: `v${v1}（${formatTime(rev1.createdAt)}）`,
            v2Label: `v${v2}（${formatTime(rev2.createdAt)}）`,
          });
          info(diff);
          const f1 = new Set((rev1.filesSnapshot ?? []).map((f) => f.path));
          const f2 = new Set((rev2.filesSnapshot ?? []).map((f) => f.path));
          const only1 = [...f1].filter((p) => !f2.has(p));
          const only2 = [...f2].filter((p) => !f1.has(p));
          const fileParts: string[] = [];
          if (only1.length > 0) fileParts.push(`仅 v${v1} 有 ${only1.length} 个`);
          if (only2.length > 0) fileParts.push(`仅 v${v2} 有 ${only2.length} 个`);
          if (fileParts.length > 0) {
            info('');
            info(
              `附属文件差异：${fileParts.join('，')}` +
                '（diff 只覆盖 SKILL.md 正文，文件明细用 versions --json 查看）',
            );
          }
        } catch (err) {
          handleError(err);
        }
      }),
  )
  .addCommand(
    new Command('rollback')
      .description('回滚技能到指定版本（回滚前自动快照，始终可撤销）')
      .argument('<id>', '技能 ID')
      .argument('<version>', '目标版本号')
      .option('--change-note <text>', '变更备注')
      .option('--yes', '跳过确认直接回滚')
      .action(async (id: string, versionRaw: string, opts) => {
        const version = parseVersion(versionRaw);
        if (version === null) return;
        const bundle = getClient();
        if (!bundle) return;

        try {
          // 预览目标版本，帮助确认
          const target: AssetRevisionDetailDto = await bundle.client.getRevision(id, version);
          if (!opts.yes) {
            info(`目标版本 v${version}（${formatTime(target.createdAt)}）：${truncateLine(target.title, 40)}`);
            if (target.changeNote) info(`当时备注：${target.changeNote}`);
            info(`附属文件快照：${(target.filesSnapshot ?? []).length} 个`);
            const answer = await prompt(
              `确认把技能 ${shortId(id)} 回滚到 v${version}？（会生成新版本快照）(y/N)`,
              'n',
            );
            if (!/^y(es)?$/i.test(answer.trim())) {
              info('已取消');
              return;
            }
          }
          const asset = await bundle.client.rollback(id, version, opts.changeNote);
          success(`已回滚：${shortId(id)} 现为 v${asset.currentVersion}（内容 = v${version}）`);
        } catch (err) {
          handleError(err);
        }
      }),
  );

/* ------------------------------ 详情打印 ------------------------------ */

const DETAIL_BODY_MAX = 1600;

function printSkillDetail(asset: AssetDto): void {
  info(`ID：${asset.id}`);
  info(`标题：${asset.title || '(无标题)'}`);
  info(`状态：${asset.status} · 范围：${asset.scope} · 版本：v${asset.currentVersion}`);
  info(`更新：${formatTime(asset.updatedAt)}`);
  if (asset.tags) info(`标签：${asset.tags}`);
  if (asset.projectAnchorName) info(`项目：${asset.projectAnchorName}`);
  if (asset.sourceUrl) info(`来源：${asset.sourceUrl}`);
  if (asset.authorName) info(`作者：${asset.authorName}`);

  const files = asset.files ?? [];
  info(`附属文件：${files.length} 个`);
  for (const f of files.slice(0, 20)) {
    info(`  · ${f.path}${f.isExecutable ? '（可执行）' : ''}`);
  }
  if (files.length > 20) {
    info(`  … 其余 ${files.length - 20} 个（--json 查看全部）`);
  }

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
