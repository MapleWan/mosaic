/**
 * mosaic sync — 把云端 active 资产渲染为本机 harness 原生文件。
 *
 * 流程：
 *   1. 读取本地凭证（缺失则提示 login）
 *   2. 解析项目锚点（--project 覆盖 > git remote 检测 > 无项目降级）
 *   3. 拉取 sync payload（memories / rules / skills / anchors）
 *   4. 检测本机已安装的 harness
 *   5. 按映射表渲染：AGENTS.md 托管块 / rules 目录 / skills 目录
 *   6. 预算护栏与告警
 *   7. 输出变更摘要或「已是最新」
 *
 * --dry-run 只预览计划，不落盘。渲染对文件系统安全：无变化不写。
 */
import { Command } from 'commander';
import { homedir } from 'node:os';
import path from 'node:path';
import { MosaicApiClient, ApiError } from '../api/client.js';
import { readCredentials } from '../config/local.js';
import { fingerprintFromRemote } from '../project/detect.js';
import { resolveProjectAnchor } from '../project/anchor.js';
import {
  detectHarnesses,
  resolveSurfacePath,
} from '../render/mapping-table.js';
import { renderAgentsMd } from '../render/agents-md.js';
import { writeManagedBlock } from '../render/managed-block.js';
import { renderRules } from '../render/rules-dir.js';
import { renderSkills } from '../render/skills-dir.js';
import { error, info, success, warn } from '../util/terminal.js';

interface SyncOptions {
  project?: string;
  dryRun?: boolean;
}

/** 单个 harness 的渲染小结 */
interface HarnessSummary {
  harness: string;
  agentsMd?: string;
  rules?: number;
  skills?: number;
}

export const syncCommand = new Command('sync')
  .description('将云端资产渲染为本机文件')
  .option('--project <name>', '覆盖项目识别')
  .option('--dry-run', '预览变更不写入')
  .action(async (opts: SyncOptions) => {
    const dryRun = opts.dryRun === true;

    // 1. 凭证
    const creds = readCredentials();
    if (!creds) {
      error('尚未登录，请先运行 `mosaic login`');
      process.exitCode = 1;
      return;
    }

    const client = new MosaicApiClient(creds.serverUrl, creds.token);
    const projectRoot = process.cwd();
    const homeDir = homedir();

    try {
      // 2. 项目锚点
      let fingerprint: string | undefined;
      let projectName: string | null = null;

      if (opts.project) {
        fingerprint = fingerprintFromRemote(opts.project);
        projectName = opts.project;
        if (!dryRun) {
          await client.findOrCreateAnchor({
            fingerprint,
            displayName: opts.project,
          });
        }
      } else {
        const resolved = dryRun
          ? await resolveAnchorDryRun(client, projectRoot)
          : await resolveProjectAnchor(client, projectRoot);
        if (resolved) {
          fingerprint = resolved.fingerprint;
          projectName = resolved.anchor.displayName;
        }
      }

      // 3. 拉取 payload
      const payload = await client.getSyncPayload(fingerprint);
      const { memories, rules, skills } = payload;

      info(
        `云端资产：规则 ${rules.length} · 技能 ${skills.length} · 记忆 ${memories.length}` +
          (projectName ? ` · 项目「${projectName}」` : ' · 无项目锚点（仅用户级）'),
      );

      // 4. 检测 harness
      const harnesses = detectHarnesses(projectRoot, homeDir);
      if (harnesses.length === 0) {
        warn(
          '未检测到任何受支持的 harness（Claude Code / Codex / Cursor / Qoder / Trae）。' +
            '\n  请先安装并初始化其一，或用 --project 指定项目后重试。',
        );
        return;
      }
      info(`检测到 harness：${harnesses.map((h) => h.name).join('、')}`);
      if (dryRun) {
        info('（dry-run：以下为计划，不会写入磁盘）');
      }
      info('');

      // 预算护栏（AGENTS.md 内容）
      const agents = renderAgentsMd(rules, memories);
      if (agents.warning) {
        warn(agents.warning);
      }

      // 5. 渲染（对已处理的绝对路径去重，避免同一 AGENTS.md 被多 harness 重复渲染）
      const summaries: HarnessSummary[] = [];
      const allErrors: string[] = [];
      const seenAgentsMd = new Set<string>();
      const seenRulesDir = new Set<string>();
      const seenSkillsDir = new Set<string>();
      let changedCount = 0;

      for (const h of harnesses) {
        const summary: HarnessSummary = { harness: h.name };

        // a. AGENTS.md 托管块
        if (h.agentsMd && (rules.length > 0 || memories.length > 0)) {
          const target = resolveSurfacePath(h.agentsMd, projectRoot, homeDir);
          if (!seenAgentsMd.has(target)) {
            seenAgentsMd.add(target);
            if (dryRun) {
              summary.agentsMd = `将写入 ${rel(target, projectRoot, homeDir)}`;
              changedCount += 1;
            } else {
              const { changed } = writeManagedBlock(target, agents.content);
              summary.agentsMd = changed
                ? `已更新 ${rel(target, projectRoot, homeDir)}`
                : `无变化 ${rel(target, projectRoot, homeDir)}`;
              if (changed) changedCount += 1;
            }
          }
        }

        // b. rules 目录
        if (h.rulesDir && rules.length > 0) {
          const target = resolveSurfacePath(h.rulesDir, projectRoot, homeDir);
          if (!seenRulesDir.has(target)) {
            seenRulesDir.add(target);
            if (dryRun) {
              summary.rules = rules.length;
              changedCount += rules.length;
            } else {
              const res = renderRules(target, rules, h.rulesDir.extension);
              summary.rules = res.written.length;
              allErrors.push(...res.errors);
              changedCount += res.written.length;
            }
          }
        }

        // c. skills 目录
        if (h.skillsDir && skills.length > 0) {
          const target = resolveSurfacePath(h.skillsDir, projectRoot, homeDir);
          if (!seenSkillsDir.has(target)) {
            seenSkillsDir.add(target);
            if (dryRun) {
              summary.skills = skills.length;
              changedCount += skills.length;
            } else {
              const res = renderSkills(target, skills);
              summary.skills = res.written.length;
              allErrors.push(...res.errors);
              changedCount += res.written.length;
            }
          }
        }

        summaries.push(summary);
      }

      // 7. 摘要输出
      printSummary(summaries, dryRun);

      if (allErrors.length > 0) {
        info('');
        warn(`部分渲染失败（${allErrors.length} 项，未中断其余）：`);
        for (const e of allErrors) {
          error(`  ${e}`);
        }
        process.exitCode = 1;
      }

      if (changedCount === 0 && allErrors.length === 0) {
        success('已是最新，无需变更');
      } else if (!dryRun) {
        success(`同步完成，共 ${changedCount} 处变更`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        error('凭证无效或已过期，请重新运行 `mosaic login`');
      } else {
        error(err instanceof Error ? err.message : String(err));
      }
      process.exitCode = 1;
    }
  });

/* ------------------------------ 内部工具 ------------------------------ */

/**
 * dry-run 下的锚点解析：不创建锚点，只做匹配探测。
 *
 * resolveProjectAnchor 会调 POST /anchors（有副作用），dry-run 不应写云端。
 * 这里退化为本地 git 检测 + 指纹计算，displayName 用本地推导，不触达服务端。
 */
async function resolveAnchorDryRun(
  _client: MosaicApiClient,
  projectRoot: string,
): Promise<{ fingerprint: string; anchor: { displayName: string } } | null> {
  const { detectGitRemote, projectDisplayName } = await import('../project/detect.js');
  const remote = detectGitRemote(projectRoot);
  if (!remote) {
    return null;
  }
  return {
    fingerprint: fingerprintFromRemote(remote),
    anchor: { displayName: projectDisplayName(projectRoot) },
  };
}

/** 打印每个 harness 的渲染小结 */
function printSummary(summaries: HarnessSummary[], dryRun: boolean): void {
  for (const s of summaries) {
    info(`[${s.harness}]`);
    if (s.agentsMd) info(`  · AGENTS.md：${s.agentsMd}`);
    if (typeof s.rules === 'number') {
      info(`  · 规则：${dryRun ? `计划写入 ${s.rules} 条` : `写入 ${s.rules} 个文件`}`);
    }
    if (typeof s.skills === 'number') {
      info(`  · 技能：${dryRun ? `计划写入 ${s.skills} 条` : `写入 ${s.skills} 个文件`}`);
    }
  }
}

/** 把绝对路径显示为相对项目根/家目录的紧凑形式 */
function rel(
  abs: string,
  projectRoot: string,
  homeDir: string,
): string {
  if (abs.startsWith(projectRoot)) {
    return path.relative(projectRoot, abs) || abs;
  }
  if (abs.startsWith(homeDir)) {
    return `~/${path.relative(homeDir, abs)}`;
  }
  return abs;
}
