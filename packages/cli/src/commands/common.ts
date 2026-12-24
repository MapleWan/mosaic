/**
 * 资产管理命令组的公共入口：凭证校验 + 客户端构造。
 *
 * 四个命令组（memory/rule/skill/knowledge）共享，未登录时统一提示并置退出码。
 */
import { AssetsApiClient } from '../api/assets-api.js';
import { readCredentials, type Credentials } from '../config/local.js';
import { error } from '../util/terminal.js';

export interface ClientBundle {
  creds: Credentials;
  client: AssetsApiClient;
}

/**
 * 获取已登录的客户端。未登录返回 null（已输出错误并设置 exitCode=1）。
 */
export function getClient(): ClientBundle | null {
  const creds = readCredentials();
  if (!creds) {
    error('尚未登录，请先运行 `mosaic login`');
    process.exitCode = 1;
    return null;
  }
  return { creds, client: new AssetsApiClient(creds.serverUrl, creds.token) };
}

/** options 中「至少提供一项」校验；全部缺失时输出错误并返回 false */
export function requireAnyField(fields: Record<string, unknown>, usage: string): boolean {
  const hasAny = Object.values(fields).some(
    (v) => v !== undefined && v !== null && v !== '',
  );
  if (!hasAny) {
    error(`至少需要提供一个修改项。用法：${usage}`);
    process.exitCode = 1;
    return false;
  }
  return true;
}

/** --tags 选项归一化：去除首尾与项间空白，空串转 undefined */
export function normalizeTags(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  return value
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .join(',');
}
