/**
 * mosaic status — 展示当前状态。
 *
 * 输出：登录态、服务器地址、当前项目锚点、云端 active 资产计数、
 * 本机检测到的 harness。只读，不写任何文件。
 */
import { Command } from 'commander';
import { homedir } from 'node:os';
import { MosaicApiClient, ApiError } from '../api/client.js';
import { getCredentialsPath, readCredentials } from '../config/local.js';
import { resolveProjectAnchor } from '../project/anchor.js';
import { detectHarnesses } from '../render/mapping-table.js';
import { error, info, warn } from '../util/terminal.js';

export const statusCommand = new Command('status')
  .description('展示当前状态')
  .action(async () => {
    const projectRoot = process.cwd();
    const homeDir = homedir();

    // 登录态
    const creds = readCredentials();
    if (!creds) {
      info('登录态：未登录');
      info(`凭证文件：${getCredentialsPath()}（不存在）`);
      info('');
      info('运行 `mosaic login` 录入 PAT 后即可同步。');
      return;
    }

    info('登录态：已登录');
    info(`服务器：${creds.serverUrl}`);
    info(`凭证文件：${getCredentialsPath()}`);
    info(`配置时间：${creds.configuredAt}`);

    // 本机 harness
    const harnesses = detectHarnesses(projectRoot, homeDir);
    info(
      harnesses.length > 0
        ? `检测到 harness：${harnesses.map((h) => h.name).join('、')}`
        : '检测到 harness：无（尚未安装受支持的工具）',
    );

    // 项目锚点 + 云端资产计数（需要网络；失败不致命，仅告警）
    const client = new MosaicApiClient(creds.serverUrl, creds.token);
    try {
      const resolved = await resolveProjectAnchor(client, projectRoot);
      if (resolved) {
        info(
          `当前项目：${resolved.anchor.displayName}` +
            `（${resolved.normalizedRemote}，${resolved.isNew ? '新锚点' : '已存在'}）`,
        );
      } else {
        info('当前项目：无（非 git 仓库或未配置 origin remote）');
      }

      const payload = await client.getSyncPayload(resolved?.fingerprint);
      info(
        `云端 active 资产：规则 ${payload.rules.length} · 技能 ${payload.skills.length} · 记忆 ${payload.memories.length}`,
      );
      info(`云端锚点总数：${payload.anchors.length}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        warn('凭证无效或已过期，请重新运行 `mosaic login`');
      } else {
        warn(
          `无法获取云端状态：${err instanceof Error ? err.message : String(err)}`,
        );
      }
      error('（本地登录态与 harness 检测不受影响）');
    }
  });
