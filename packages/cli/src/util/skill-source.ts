/**
 * 技能上传来源统一入口：自动识别「技能目录」或「.zip 压缩包」（一次一个技能）。
 */
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseSkillZip, SkillArchiveError } from './skill-archive.js';
import { readSkillDir, SkillDirError, type SkillFile } from './skill-dir.js';
import type { AssetMeta } from './asset-meta.js';

/** 统一读取结果 */
export interface SkillSourceContents {
  /** 来源类型：目录或 zip */
  kind: 'directory' | 'zip';
  /** SKILL.md 正文 */
  content: string;
  /** 附属文件 */
  files: SkillFile[];
  /** .mosaic.json 元数据（目录内或 zip 根目录内，可空） */
  meta: AssetMeta | null;
  /** 缺省标题兜底名：目录为目录名，zip 为内部根目录名或 zip 文件名去后缀 */
  sourceName: string;
  /** 目录模式下的绝对路径（用于回写 .mosaic.json）；zip 模式为 null */
  dirPath: string | null;
}

export class SkillSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillSourceError';
  }
}

/**
 * 读取技能来源（目录或 .zip 文件）。
 * @param sourcePath 目录路径或 zip 文件路径
 */
export function readSkillSource(sourcePath: string): SkillSourceContents {
  const absPath = path.resolve(sourcePath);
  if (!existsSync(absPath)) {
    throw new SkillSourceError(`技能路径不存在：${absPath}`);
  }
  const st = statSync(absPath);
  if (st.isDirectory()) {
    const loaded = readSkillDir(absPath);
    return {
      kind: 'directory',
      content: loaded.content,
      files: loaded.files,
      meta: loaded.meta,
      sourceName: path.basename(absPath),
      dirPath: absPath,
    };
  }
  if (st.isFile() && /\.zip$/i.test(absPath)) {
    const loaded = parseSkillZip(absPath);
    return {
      kind: 'zip',
      content: loaded.content,
      files: loaded.files,
      meta: loaded.meta,
      sourceName: loaded.rootName,
      dirPath: null,
    };
  }
  throw new SkillSourceError(`仅支持技能目录或 .zip 压缩包：${absPath}`);
}

/** 解析 create / update 的 --dir / --zip 互斥选项 */
export function resolveSourceOption(opts: { dir?: string; zip?: string }): string {
  const dir = opts.dir?.trim();
  const zip = opts.zip?.trim();
  if (dir && zip) {
    throw new SkillSourceError('--dir 与 --zip 只能二选一（一次只上传一个技能）');
  }
  if (dir) return dir;
  if (zip) return zip;
  throw new SkillSourceError('请提供 --dir <技能目录> 或 --zip <压缩包路径> 之一');
}

export { SkillArchiveError, SkillDirError };
