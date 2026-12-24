/**
 * 技能目录渲染：每条技能写成一个子目录，内含 SKILL.md。
 *
 * 结构约定（对齐 Claude Code / Qoder skills）：
 *   <skillsDir>/<skill-slug>/SKILL.md
 *   <skillsDir>/<skill-slug>/<file.path>（附属文件，如 scripts/build.sh）
 *
 * SKILL.md 带 YAML frontmatter（name / description），正文为技能内容。
 * 附属文件按相对路径还原目录树，isExecutable=true 的渲染后 chmod +x。
 * 幂等安全：先读旧内容对比，仅在变化时写入；单条失败不中断整批。
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { AssetDto } from '@maple/shared';
import { slugify } from '../util/slug.js';

/** 渲染结果 */
export interface RenderSkillsResult {
  /** 实际写入（新建或有变化）的文件绝对路径（含 SKILL.md 与附属文件） */
  written: string[];
  /** 单条失败信息（不中断整批） */
  errors: string[];
}

/** 技能入口文件名 */
const SKILL_FILE = 'SKILL.md';
/** 可执行权限位：属主/组/其他均可执行 */
const EXEC_MODE = 0o755;
/** 普通文件权限位 */
const FILE_MODE = 0o644;

/**
 * 把技能渲染到目录。
 *
 * @param skillsDir 目标目录绝对路径
 * @param skills 生效技能列表
 */
export function renderSkills(
  skillsDir: string,
  skills: AssetDto[],
): RenderSkillsResult {
  const written: string[] = [];
  const errors: string[] = [];

  if (skills.length === 0) {
    return { written, errors };
  }

  try {
    mkdirSync(skillsDir, { recursive: true });
  } catch (err) {
    errors.push(`无法创建技能目录 ${skillsDir}：${describe(err)}`);
    return { written, errors };
  }

  const usedDirs = new Set<string>();

  for (const skill of skills) {
    try {
      const base = slugify(skill.title || skill.content.slice(0, 40), 'skill');
      const dirName = uniqueDirName(base, usedDirs);
      const skillDir = path.join(skillsDir, dirName);
      mkdirSync(skillDir, { recursive: true });

      const filePath = path.join(skillDir, SKILL_FILE);
      const body = renderSkillFile(skill, dirName);

      if (existsSync(filePath) && readFileSync(filePath, 'utf8') === body) {
        // SKILL.md 无变化，但附属文件仍需核对
      } else {
        writeFileSync(filePath, body, 'utf8');
        written.push(filePath);
      }

      // 附属文件：还原完整目录树（scripts/references/assets 等）
      for (const file of skill.files ?? []) {
        const relPath = safeRelative(skillDir, file.path);
        if (!relPath) {
          errors.push(
            `技能「${skill.title || skill.id}」附属文件路径非法已跳过：${file.path}`,
          );
          continue;
        }
        const absPath = path.join(skillDir, relPath);
        mkdirSync(path.dirname(absPath), { recursive: true });
        const changed =
          !existsSync(absPath) || readFileSync(absPath, 'utf8') !== file.content;
        if (changed) {
          writeFileSync(absPath, file.content, 'utf8');
          written.push(absPath);
        }
        // 无论内容是否变化都对齐权限位（幂等）
        try {
          chmodSync(absPath, file.isExecutable ? EXEC_MODE : FILE_MODE);
        } catch (err) {
          errors.push(
            `技能「${skill.title || skill.id}」附属文件 chmod 失败：${relPath}（${describe(err)}）`,
          );
        }
      }
    } catch (err) {
      errors.push(`技能「${skill.title || skill.id}」写入失败：${describe(err)}`);
    }
  }

  return { written, errors };
}

/* ------------------------------ 内部工具 ------------------------------ */

/**
 * 把附属文件的相对路径收敛到技能目录内，阻断 ../ 越界与绝对路径。
 * @returns 归一化后的相对路径；非法时返回 null
 */
function safeRelative(skillDir: string, rawPath: string): string | null {
  if (typeof rawPath !== 'string') return null;
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized || path.isAbsolute(normalized)) return null;
  const abs = path.resolve(skillDir, normalized);
  const rel = path.relative(skillDir, abs);
  // 越界（以 .. 开头）或解析回技能目录自身都视为非法
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel;
}

/** 生成不冲突的目录名 */
function uniqueDirName(base: string, used: Set<string>): string {
  let candidate = base;
  let index = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${index}`;
    index += 1;
  }
  used.add(candidate);
  return candidate;
}

/** 渲染单个 SKILL.md：frontmatter + 正文 */
function renderSkillFile(skill: AssetDto, dirName: string): string {
  const name = dirName;
  const title = skill.title?.trim() || name;
  const description = escapeFrontmatter(skill.tags?.trim() || title);
  const body = skill.content.trim();
  const frontmatter = [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    '---',
    '',
  ].join('\n');
  return `${frontmatter}# ${title}\n\n${body}\n`;
}

/** frontmatter 值转义：去掉可能破坏 YAML 的字符 */
function escapeFrontmatter(value: string): string {
  return value.replace(/[\r\n":]/g, ' ').trim() || 'mosaic skill';
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
