/**
 * 规则目录渲染：每条规则写成一个独立文件（.md / .mdc）。
 *
 * 幂等安全：先读旧内容对比，仅在变化时写入；单文件失败不中断整批。
 * 对于 Cursor 的 .mdc，附带最小 frontmatter（description / alwaysApply）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AssetDto } from '@maple/shared';
import { slugify, uniqueFileName } from '../util/slug.js';

/** 渲染结果 */
export interface RenderFilesResult {
  /** 实际写入（新建或有变化）的文件绝对路径 */
  written: string[];
  /** 单文件失败信息（不中断整批） */
  errors: string[];
}

/**
 * 把规则渲染到目录。
 *
 * @param rulesDir 目标目录绝对路径
 * @param rules 生效规则列表
 * @param extension 文件扩展名（不含点），默认 md
 */
export function renderRules(
  rulesDir: string,
  rules: AssetDto[],
  extension = 'md',
): RenderFilesResult {
  const written: string[] = [];
  const errors: string[] = [];

  if (rules.length === 0) {
    return { written, errors };
  }

  try {
    mkdirSync(rulesDir, { recursive: true });
  } catch (err) {
    errors.push(`无法创建规则目录 ${rulesDir}：${describe(err)}`);
    return { written, errors };
  }

  const usedNames = new Set<string>();

  for (const rule of rules) {
    try {
      const base = slugify(rule.title || rule.content.slice(0, 40), 'rule');
      const fileName = uniqueFileName(base, extension, usedNames);
      const filePath = path.join(rulesDir, fileName);
      const body = renderRuleFile(rule, extension);

      if (existsSync(filePath) && readFileSync(filePath, 'utf8') === body) {
        continue; // 无变化
      }
      writeFileSync(filePath, body, 'utf8');
      written.push(filePath);
    } catch (err) {
      errors.push(`规则「${rule.title || rule.id}」写入失败：${describe(err)}`);
    }
  }

  return { written, errors };
}

/* ------------------------------ 内部工具 ------------------------------ */

/** 按扩展名渲染单条规则文件内容 */
function renderRuleFile(rule: AssetDto, extension: string): string {
  const title = rule.title?.trim() || '未命名规则';
  const body = rule.content.trim();
  const tags = rule.tags?.trim();

  if (extension === 'mdc') {
    // Cursor .mdc：最小 frontmatter，alwaysApply 让规则常驻上下文
    const description = escapeFrontmatter(tags || title);
    const frontmatter = [
      '---',
      `description: ${description}`,
      'alwaysApply: true',
      '---',
      '',
    ].join('\n');
    return `${frontmatter}# ${title}\n\n${body}\n`;
  }

  return `# ${title}\n\n${body}\n`;
}

/** frontmatter 值转义：去掉可能破坏 YAML 的字符 */
function escapeFrontmatter(value: string): string {
  return value.replace(/[\r\n":]/g, ' ').trim() || 'mosaic rule';
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
