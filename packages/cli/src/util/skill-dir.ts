/**
 * 技能目录读写工具（skill push/pull/create/update 的本地载体）。
 *
 * 目录约定：
 *   my-skill/
 *   ├── SKILL.md          ← 主内容（对应 asset.content）
 *   ├── scripts/build.sh  ← 附属文件（isExecutable=true，读时检测 x 权限位）
 *   ├── references/api.md ← 附属文件
 *   └── .mosaic.json      ← 元数据（util/asset-meta.ts 读写，push/pull 判 create/update）
 *
 * 读取规则：
 *   - SKILL.md 必须存在，否则抛错；
 *   - 跳过隐藏文件/目录（. 开头，含 .mosaic.json、.DS_Store、.git）与 node_modules；
 *   - 附属文件相对路径统一为 POSIX 分隔符（/），与服务端 files[].path 同构。
 *
 * 写入规则：
 *   - SKILL.md + 全部附属文件（mkdir -p）+ .mosaic.json；
 *   - isExecutable=true 的文件写入后 chmod 0o755；
 *   - 附属文件路径做越界防护（拒绝绝对路径与 ..）。
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { readAssetMeta, writeAssetMeta, type AssetMeta } from './asset-meta.js';

/** 技能入口文件名 */
const SKILL_FILE = 'SKILL.md';
/** 可执行权限位 */
const EXEC_MODE = 0o755;
/** 普通文件权限位 */
const FILE_MODE = 0o644;

/** 单个附属文件（与服务端 ReplaceFilesInput.files 元素同构） */
export interface SkillFile {
  path: string;
  content: string;
  isExecutable: boolean;
}

/** 读取结果：主内容 + 附属文件 + 元数据（可空） */
export interface SkillDirContents {
  content: string;
  files: SkillFile[];
  meta: AssetMeta | null;
}

/** 写入载荷 */
export interface SkillDirWritePayload {
  content: string;
  files: SkillFile[];
  meta?: AssetMeta | null;
}

/** readSkillDir 的领域错误（命令层直接向用户展示 message） */
export class SkillDirError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillDirError';
  }
}

/**
 * 递归读取技能目录。
 *
 * @param dir 技能目录绝对/相对路径
 * @throws SkillDirError 目录不存在、不是目录、或缺少 SKILL.md
 */
export function readSkillDir(dir: string): SkillDirContents {
  const absDir = path.resolve(dir);
  if (!existsSync(absDir) || !statSync(absDir).isDirectory()) {
    throw new SkillDirError(`技能目录不存在或不是目录：${absDir}`);
  }

  const skillFile = path.join(absDir, SKILL_FILE);
  if (!existsSync(skillFile) || !statSync(skillFile).isFile()) {
    throw new SkillDirError(
      `缺少 ${SKILL_FILE}：技能目录必须包含 ${absDir}${path.sep}${SKILL_FILE}`,
    );
  }

  const content = readFileSync(skillFile, 'utf8');
  if (!content.trim()) {
    throw new SkillDirError(`${SKILL_FILE} 内容为空，无法上传`);
  }

  const files: SkillFile[] = [];
  walkFiles(absDir, absDir, files);

  return { content, files, meta: readAssetMeta(absDir) };
}

/**
 * 把技能写入目录（SKILL.md + 附属文件树 + .mosaic.json）。
 * 目录不存在则递归创建；已存在的文件直接覆盖。
 */
export function writeSkillDir(dir: string, data: SkillDirWritePayload): void {
  const absDir = path.resolve(dir);
  mkdirSync(absDir, { recursive: true });

  writeFileSync(path.join(absDir, SKILL_FILE), data.content, 'utf8');

  for (const file of data.files) {
    const rel = safeRelative(file.path);
    if (!rel) {
      throw new SkillDirError(`附属文件路径非法（需为目录内相对路径）：${file.path}`);
    }
    const abs = path.join(absDir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, file.content, 'utf8');
    try {
      chmodSync(abs, file.isExecutable ? EXEC_MODE : FILE_MODE);
    } catch {
      // chmod 失败不致命（某些文件系统不支持权限位），内容已正确写入
    }
  }

  if (data.meta) {
    writeAssetMeta(absDir, data.meta);
  }
}

/* ------------------------------ 内部工具 ------------------------------ */

/**
 * 递归收集附属文件（跳过 SKILL.md、隐藏项与 node_modules）。
 * @param rootDir 技能根目录（用于计算相对路径）
 * @param current 当前遍历目录
 * @param out 收集结果
 */
function walkFiles(rootDir: string, current: string, out: SkillFile[]): void {
  for (const entry of safeReaddir(current)) {
    if (entry === SKILL_FILE || entry === 'node_modules' || entry.startsWith('.')) {
      continue;
    }
    const abs = path.join(current, entry);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      walkFiles(rootDir, abs, out);
    } else if (st.isFile()) {
      out.push({
        path: toPosix(path.relative(rootDir, abs)),
        content: readFileSync(abs, 'utf8'),
        isExecutable: (st.mode & 0o111) !== 0,
      });
    }
  }
}

/** 安全读目录：失败返回空数组 */
function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** 路径分隔符统一为 POSIX 风格 */
function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

/** 附属文件相对路径防护：拒绝绝对路径、.. 越界与目录自身 */
function safeRelative(rawPath: string): string | null {
  if (typeof rawPath !== 'string') return null;
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized || normalized.startsWith('/')) return null;
  const rel = path.normalize(normalized);
  if (rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel;
}
