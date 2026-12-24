/**
 * 各 Agent harness 的渲染映射表。
 *
 * 每个 harness 声明它支持的「渲染面」（surface）：
 *   - agentsMd：项目/家目录下的 AGENTS.md 托管块
 *   - rulesDir：规则目录（每条规则一个文件）
 *   - skillsDir：技能目录（每条技能一个子目录）
 *
 * 未声明的面（undefined）在 sync 时跳过——避免向不支持的 harness 写入无意义文件。
 * detect 用于判断本机是否安装了该 harness（目录或配置文件存在）。
 */
import { existsSync } from 'node:fs';
import path from 'node:path';

/** 相对基准：项目根或用户家目录 */
export type RelativeBase = 'project' | 'home';

/** 一个渲染面的位置描述 */
export interface HarnessSurface {
  /** 相对路径（相对 project 根或 home 目录） */
  path: string;
  /** 基准 */
  relative: RelativeBase;
}

/** 规则目录面（额外带文件扩展名） */
export interface RulesSurface extends HarnessSurface {
  /** 规则文件扩展名，如 md / mdc（不含点） */
  extension: string;
}

/** 单个 harness 的完整映射 */
export interface HarnessMapping {
  /** 稳定标识 */
  id: string;
  /** 展示名 */
  name: string;
  /** AGENTS.md 托管块位置（可选） */
  agentsMd?: HarnessSurface;
  /** 规则目录（可选） */
  rulesDir?: RulesSurface;
  /** 技能目录（可选） */
  skillsDir?: HarnessSurface;
  /** 检测该 harness 是否存在 */
  detect: (projectRoot: string, homeDir: string) => boolean;
}

/** 任一候选路径存在即判定安装 */
function anyExists(...candidates: string[]): boolean {
  return candidates.some((c) => existsSync(c));
}

/**
 * 内置 harness 映射表。
 *
 * 路径依据各家约定：
 *   - Claude Code：AGENTS.md（项目）+ ~/.claude/skills
 *   - Codex：AGENTS.md（项目）+ ~/.codex/skills
 *   - Cursor：AGENTS.md + 项目 .cursor/rules/*.mdc + .cursor/skills
 *   - Qoder：AGENTS.md + 项目 .qoder/rules/*.md + .qoder/skills
 *   - Trae：项目 .trae/rules/*.md + ~/.trae/skills
 */
export const HARNESS_MAPPINGS: HarnessMapping[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    agentsMd: { path: 'AGENTS.md', relative: 'project' },
    skillsDir: { path: '.claude/skills', relative: 'home' },
    detect: (projectRoot, homeDir) =>
      anyExists(
        path.join(homeDir, '.claude'),
        path.join(projectRoot, '.claude'),
        path.join(projectRoot, 'CLAUDE.md'),
      ),
  },
  {
    id: 'codex',
    name: 'Codex',
    agentsMd: { path: 'AGENTS.md', relative: 'project' },
    skillsDir: { path: '.codex/skills', relative: 'home' },
    detect: (_projectRoot, homeDir) => anyExists(path.join(homeDir, '.codex')),
  },
  {
    id: 'cursor',
    name: 'Cursor',
    agentsMd: { path: 'AGENTS.md', relative: 'project' },
    rulesDir: { path: '.cursor/rules', relative: 'project', extension: 'mdc' },
    skillsDir: { path: '.cursor/skills', relative: 'project' },
    detect: (projectRoot, homeDir) =>
      anyExists(
        path.join(projectRoot, '.cursor'),
        path.join(homeDir, '.cursor'),
      ),
  },
  {
    id: 'qoder',
    name: 'Qoder',
    agentsMd: { path: 'AGENTS.md', relative: 'project' },
    rulesDir: { path: '.qoder/rules', relative: 'project', extension: 'md' },
    skillsDir: { path: '.qoder/skills', relative: 'project' },
    detect: (projectRoot, homeDir) =>
      anyExists(
        path.join(projectRoot, '.qoder'),
        path.join(homeDir, '.qoder'),
      ),
  },
  {
    id: 'trae',
    name: 'Trae',
    rulesDir: { path: '.trae/rules', relative: 'project', extension: 'md' },
    skillsDir: { path: '.trae/skills', relative: 'home' },
    detect: (projectRoot, homeDir) =>
      anyExists(
        path.join(projectRoot, '.trae'),
        path.join(homeDir, '.trae'),
      ),
  },
];

/**
 * 按 id 查找映射。
 */
export function getHarness(id: string): HarnessMapping | undefined {
  return HARNESS_MAPPINGS.find((h) => h.id === id);
}

/**
 * 检测本机已安装的 harness 列表。
 * @param projectRoot 项目根目录
 * @param homeDir 用户家目录
 */
export function detectHarnesses(
  projectRoot: string,
  homeDir: string,
): HarnessMapping[] {
  return HARNESS_MAPPINGS.filter((h) => {
    try {
      return h.detect(projectRoot, homeDir);
    } catch {
      return false;
    }
  });
}

/**
 * 把渲染面的相对路径解析为绝对路径。
 */
export function resolveSurfacePath(
  surface: HarnessSurface,
  projectRoot: string,
  homeDir: string,
): string {
  const base = surface.relative === 'home' ? homeDir : projectRoot;
  return path.isAbsolute(surface.path)
    ? surface.path
    : path.join(base, surface.path);
}
