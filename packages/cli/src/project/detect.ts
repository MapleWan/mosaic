/**
 * Git 项目检测与指纹计算。
 *
 * 仅用 Node 原生 child_process / crypto。fingerprint 是归一化 remote 的
 * SHA-256 hex，与服务端 ProjectAnchor.fingerprint 约定一致。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

/**
 * 探测当前目录所属 git 仓库的 origin remote URL。
 * @param cwd 工作目录，默认 process.cwd()
 * @returns remote URL；非 git 仓库或无 origin 时返回 null
 */
export function detectGitRemote(cwd: string = process.cwd()): string | null {
  try {
    const out = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5_000,
    });
    const url = out.trim();
    return url.length > 0 ? url : null;
  } catch {
    // 非 git 仓库、无 origin、或 git 未安装：一律视为无 remote
    return null;
  }
}

/**
 * 归一化 remote URL，抹平协议/后缀/大小写/分隔符差异，
 * 使同一仓库的 SSH 与 HTTPS 形式得到相同结果。
 *
 * 规则：
 *   - 去协议：https:// / http:// / git:// / ssh://
 *   - 去用户：git@host → host
 *   - 去 .git 后缀
 *   - 分隔符统一为 /（scp 形式 host:path → host/path）
 *   - 全部小写
 *
 * 例：git@github.com:User/Repo.git → github.com/user/repo
 *     https://github.com/User/Repo.git → github.com/user/repo
 */
export function normalizeRemoteUrl(url: string): string {
  let value = url.trim();
  if (!value) {
    return '';
  }

  // 去掉各类协议前缀
  value = value.replace(/^(?:https?|git|ssh):\/\//i, '');

  // 去掉 scp 形式里的用户（git@host:...），保留 host
  value = value.replace(/^[^@/]+@/, '');

  // scp 形式 host:path → host/path：仅当首个 ':' 之前不含 '/' 时替换
  // （path 形式已含 '/'，不会匹配；ssh://host:port/path 属少见情形，容忍）
  value = value.replace(/^([^/:]+):/, '$1/');

  // 去掉末尾 .git
  value = value.replace(/\.git$/i, '');

  // 去掉首尾多余斜杠
  value = value.replace(/^\/+|\/+$/g, '');

  return value.toLowerCase();
}

/**
 * 由 remote URL 计算项目指纹：归一化后取 SHA-256 hex。
 * @param url 原始或已归一化的 remote URL
 */
export function fingerprintFromRemote(url: string): string {
  const normalized = normalizeRemoteUrl(url);
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * 从归一化 remote 推导一个人类可读的项目名（用于锚点 displayName）。
 * 取最后一段路径；无 remote 时回退到目录名由调用方决定。
 */
export function projectDisplayName(cwd: string = process.cwd()): string {
  const remote = detectGitRemote(cwd);
  if (remote) {
    const normalized = normalizeRemoteUrl(remote);
    const last = normalized.split('/').filter(Boolean).pop();
    if (last) {
      return last;
    }
  }
  // 回退：当前目录名
  const segments = cwd.split(/[\\/]/).filter(Boolean);
  return segments[segments.length - 1] ?? 'project';
}
