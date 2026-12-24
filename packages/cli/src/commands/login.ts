/**
 * mosaic login — 录入 PAT 凭证。
 *
 * 取值优先级：
 *   server：--server > 环境变量 MOSAIC_SERVER_URL > 已存凭证 > 交互输入
 *   token： --token  > 交互输入（隐藏回显）
 * 录入后调 verifyToken 验证，通过才落盘到 ~/.config/mosaic/credentials.json（0600）。
 */
import { Command } from 'commander';
import { PAT_PREFIX } from '@maple/shared';
import { MosaicApiClient, ApiError } from '../api/client.js';
import {
  normalizeServerUrl,
  readCredentials,
  writeCredentials,
} from '../config/local.js';
import { error, info, prompt, promptSecret, success, warn } from '../util/terminal.js';

interface LoginOptions {
  token?: string;
  server?: string;
}

export const loginCommand = new Command('login')
  .description('录入 PAT 凭证')
  .option('--token <token>', 'Personal Access Token')
  .option('--server <url>', 'Mosaic 服务器地址')
  .action(async (opts: LoginOptions) => {
    try {
      const existing = readCredentials();

      // 1. 解析服务器地址
      let serverUrl =
        opts.server ??
        process.env.MOSAIC_SERVER_URL ??
        existing?.serverUrl ??
        '';
      if (!serverUrl) {
        serverUrl = await prompt('Mosaic 服务器地址', 'http://localhost:3000');
      }
      serverUrl = normalizeServerUrl(serverUrl);
      if (!serverUrl) {
        error('服务器地址不能为空');
        process.exitCode = 1;
        return;
      }

      // 2. 解析 token
      let token = opts.token ?? '';
      if (!token) {
        token = await promptSecret('Personal Access Token');
      }
      token = token.trim();
      if (!token) {
        error('Token 不能为空');
        process.exitCode = 1;
        return;
      }
      if (!token.startsWith(PAT_PREFIX)) {
        warn(`Token 通常以 ${PAT_PREFIX} 开头，请确认是否复制完整`);
      }

      // 3. 验证
      info(`正在验证 ${serverUrl} …`);
      const client = new MosaicApiClient(serverUrl, token);
      const result = await client.verifyToken();
      if (!result.valid) {
        error('Token 无效，请重新创建或复制');
        process.exitCode = 1;
        return;
      }

      // 4. 落盘
      writeCredentials({
        token,
        serverUrl,
        configuredAt: new Date().toISOString(),
      });

      // 5. 成功提示
      success('登录成功，凭证已保存');
      info(`  服务器：${serverUrl}`);
      info(`  Token：${maskToken(token)}`);
      info('');
      info('下一步：在项目目录运行 `mosaic sync` 拉取并渲染资产。');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        error('Token 无效或已过期，请到 Mosaic 设置页重新创建 PAT');
      } else {
        error(err instanceof Error ? err.message : String(err));
      }
      process.exitCode = 1;
    }
  });

/** 掩码 token，仅保留前缀与末 4 位 */
function maskToken(token: string): string {
  if (token.length <= 10) {
    return `${token.slice(0, 4)}****`;
  }
  return `${token.slice(0, 8)}****${token.slice(-4)}`;
}
