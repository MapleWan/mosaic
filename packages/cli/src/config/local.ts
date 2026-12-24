/**
 * 本地凭证与配置管理（~/.config/mosaic/）。
 *
 * 仅使用 Node 原生 API（os/path/fs）。凭证文件权限强制 0600，
 * 避免同机其他用户读取到 PAT 明文。
 */
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** 凭证文件结构 */
export interface Credentials {
  /** PAT 明文（msc_ 前缀） */
  token: string;
  /** Mosaic 服务器根地址，例如 https://mosaic.example.com */
  serverUrl: string;
  /** ISO 时间戳，记录写入时刻 */
  configuredAt: string;
}

/** 配置目录名 */
const CONFIG_DIR_NAME = 'mosaic';
/** 凭证文件名 */
const CREDENTIALS_FILE = 'credentials.json';
/** 凭证文件权限：仅属主可读写 */
const CREDENTIALS_MODE = 0o600;

/**
 * 返回配置目录路径。
 *
 * 优先 XDG_CONFIG_HOME（若为绝对路径），否则回退到 ~/.config；
 * 目录名固定为 mosaic。不会自动创建目录。
 */
export function getConfigDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base =
    xdg && path.isAbsolute(xdg) ? xdg : path.join(homedir(), '.config');
  return path.join(base, CONFIG_DIR_NAME);
}

/** 凭证文件绝对路径 */
export function getCredentialsPath(): string {
  return path.join(getConfigDir(), CREDENTIALS_FILE);
}

/**
 * 读取凭证。文件不存在或内容损坏时返回 null（不抛异常）。
 */
export function readCredentials(): Credentials | null {
  const file = getCredentialsPath();
  if (!existsSync(file)) {
    return null;
  }
  try {
    const raw = readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw) as Partial<Credentials>;
    if (
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      typeof parsed.serverUrl === 'string' &&
      parsed.serverUrl.length > 0
    ) {
      return {
        token: parsed.token,
        serverUrl: parsed.serverUrl,
        configuredAt:
          typeof parsed.configuredAt === 'string'
            ? parsed.configuredAt
            : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 写入凭证：确保目录存在，写文件后强制 0600 权限。
 */
export function writeCredentials(creds: Credentials): void {
  const dir = getConfigDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = getCredentialsPath();
  writeFileSync(file, JSON.stringify(creds, null, 2) + '\n', {
    encoding: 'utf8',
    mode: CREDENTIALS_MODE,
  });
  // writeFileSync 的 mode 受 umask 影响，这里显式再收敛一次
  chmodSync(file, CREDENTIALS_MODE);
}

/**
 * 清除凭证：删除凭证文件（不存在时静默）。
 */
export function clearCredentials(): void {
  const file = getCredentialsPath();
  if (existsSync(file)) {
    rmSync(file, { force: true });
  }
}

/**
 * 归一化服务器地址：去除末尾斜杠，补全协议。
 * 例：mosaic.example.com → https://mosaic.example.com
 */
export function normalizeServerUrl(input: string): string {
  let url = input.trim();
  if (!url) {
    return url;
  }
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  return url.replace(/\/+$/, '');
}
