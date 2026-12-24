/**
 * mosaic adopt — 扫描本机 harness 记忆目录，提炼上云。
 *
 * 支持的来源（第一期）：
 * - Claude Code：~/.claude/ 下的记忆相关文件（CLAUDE.md 等）与项目根 CLAUDE.md
 * - Qoder：项目 .qoder/rules/ 与全局 ~/.qoder/rules/ 目录下的规则
 *
 * 流程：预览 → 确认 → 逐条上传（REST POST /assets/memories，走服务端同一捕获闭环）→ 全部进 pending。
 * 上传失败不中断整批，最后汇总；用户随后到 Web 收件箱审核确认。
 */
import { Command } from 'commander';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { MAX_MEMORY_RAW_INPUT_LENGTH, type MemoryCategory } from '@maple/shared';
import { MosaicApiClient, ApiError } from '../api/client.js';
import { readCredentials } from '../config/local.js';
import { error, info, prompt, success, warn } from '../util/terminal.js';

/** 一条待导入的记忆素材 */
interface AdoptItem {
  /** 来源 harness 标识（claude-code / qoder） */
  source: string;
  /** 素材所在文件绝对路径 */
  filePath: string;
  /** 提炼出的正文（已截断到服务端上限） */
  content: string;
  /** 建议分类（memory.save 的 category） */
  suggestedCategory: MemoryCategory;
}

interface AdoptOptions {
  dryRun?: boolean;
  yes?: boolean;
  source?: string[];
}

/** 受支持的来源集合 */
const KNOWN_SOURCES = ['claude-code', 'qoder'] as const;
/** 单条正文摘要在预览里的最大显示长度 */
const PREVIEW_SUMMARY_LEN = 60;
/** 少于该长度的片段视为噪声丢弃 */
const MIN_ENTRY_LEN = 12;

export const adoptCommand = new Command('adopt')
  .description('扫描本机 harness 记忆并导入 Mosaic')
  .option('--dry-run', '仅预览，不上传')
  .option('--yes', '跳过确认直接上传')
  .option('--source <sources...>', '指定来源（claude-code, qoder）', [
    'claude-code',
    'qoder',
  ])
  .action(async (opts: AdoptOptions) => {
    const dryRun = opts.dryRun === true;
    const assumeYes = opts.yes === true;

    // 0. 校验来源
    const sources = normalizeSources(opts.source);
    if (sources.length === 0) {
      error(
        `没有有效的来源。可选：${KNOWN_SOURCES.join('、')}`,
      );
      process.exitCode = 1;
      return;
    }

    // 1. 凭证
    const creds = readCredentials();
    if (!creds) {
      error('尚未登录，请先运行 `mosaic login`');
      process.exitCode = 1;
      return;
    }

    const homeDir = homedir();
    const projectRoot = process.cwd();

    // 2. 扫描
    info(`扫描来源：${sources.join('、')}`);
    const items: AdoptItem[] = [];
    for (const source of sources) {
      if (source === 'claude-code') {
        items.push(...scanClaudeCode(homeDir, projectRoot));
      } else if (source === 'qoder') {
        items.push(...scanQoder(projectRoot, homeDir));
      }
    }

    if (items.length === 0) {
      success('未发现可导入的记忆条目（来源目录不存在或内容为空）');
      return;
    }

    // 3. 预览
    printPreview(items, projectRoot, homeDir);

    if (dryRun) {
      info('');
      info(`（dry-run）共发现 ${items.length} 条，未上传。去掉 --dry-run 执行导入。`);
      return;
    }

    // 4. 确认
    if (!assumeYes) {
      const answer = await prompt(
        `确认将以上 ${items.length} 条导入 Mosaic 收件箱？(y/N)`,
        'n',
      );
      if (!/^y(es)?$/i.test(answer.trim())) {
        info('已取消，未上传任何条目。');
        return;
      }
    }

    // 5. 逐条上传
    const client = new MosaicApiClient(creds.serverUrl, creds.token);
    let okCount = 0;
    const failures: Array<{ item: AdoptItem; reason: string }> = [];

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const label = `[${i + 1}/${items.length}]`;
      info(`${label} 正在上传 · ${item.source} · ${summarize(item.content)}`);
      try {
        await client.createMemory({
          content: item.content,
          category: item.suggestedCategory,
          scope: 'user',
          harness: `adopt:${item.source}`.slice(0, 50),
        });
        okCount += 1;
      } catch (err) {
        let reason: string;
        if (err instanceof ApiError && err.status === 401) {
          reason = '凭证无效或已过期，请重新运行 `mosaic login`';
        } else if (err instanceof ApiError && err.status === 404) {
          // POST /api/assets/memories 为 Phase 2 端点，后端定型前调用会 404
          reason = '服务端暂无记忆捕获端点（POST /api/assets/memories 将随 Phase 2 上线）';
        } else {
          reason = err instanceof Error ? err.message : String(err);
        }
        failures.push({ item, reason });
        // 401 后续必然继续失败，提前中止
        if (err instanceof ApiError && err.status === 401) {
          error(reason);
          break;
        }
      }
    }

    // 6. 汇总
    info('');
    if (failures.length === 0) {
      success(`导入完成：${okCount} 条已进入待审收件箱。`);
    } else {
      warn(`导入结束：成功 ${okCount} 条，失败 ${failures.length} 条。`);
      for (const f of failures) {
        error(`  · [${f.item.source}] ${summarize(f.item.content)} — ${f.reason}`);
      }
      process.exitCode = 1;
    }

    if (okCount > 0) {
      info('');
      info('下一步：前往 Mosaic Web 收件箱审核这些待确认记忆，确认后才会生效与同步。');
    }
  });

/* ------------------------------ 扫描：Claude Code ------------------------------ */

/**
 * 扫描 Claude Code 记忆。
 *
 * 覆盖：~/.claude/CLAUDE.md、~/.claude/ 顶层其余 *.md、项目根 CLAUDE.md。
 * 每个文件按标题切分为若干有意义条目。
 */
export function scanClaudeCode(homeDir: string, projectRoot?: string): AdoptItem[] {
  const items: AdoptItem[] = [];
  const seen = new Set<string>();

  const claudeDir = path.join(homeDir, '.claude');
  const candidates: string[] = [];

  if (existsSync(claudeDir) && statSync(claudeDir).isDirectory()) {
    // 用户级 CLAUDE.md 优先
    const userMemory = path.join(claudeDir, 'CLAUDE.md');
    if (existsSync(userMemory)) candidates.push(userMemory);
    // 顶层其余 .md（不递归，避免误扫缓存/插件目录）
    for (const entry of safeReaddir(claudeDir)) {
      if (!entry.toLowerCase().endsWith('.md')) continue;
      const abs = path.join(claudeDir, entry);
      if (abs === userMemory) continue;
      if (existsSync(abs) && statSync(abs).isFile()) candidates.push(abs);
    }
  }

  // 项目根 CLAUDE.md
  if (projectRoot) {
    const projectMemory = path.join(projectRoot, 'CLAUDE.md');
    if (existsSync(projectMemory) && statSync(projectMemory).isFile()) {
      candidates.push(projectMemory);
    }
  }

  for (const filePath of candidates) {
    if (seen.has(filePath)) continue;
    seen.add(filePath);
    const content = safeRead(filePath);
    if (!content) continue;
    for (const entry of extractEntries(content)) {
      items.push(makeItem('claude-code', filePath, entry));
    }
  }

  return items;
}

/* ------------------------------ 扫描：Qoder ------------------------------ */

/**
 * 扫描 Qoder 规则/记忆。
 *
 * 覆盖：项目 .qoder/rules/ 与全局 ~/.qoder/rules/ 下的 *.md（不递归）。
 */
export function scanQoder(projectRoot: string, homeDir: string): AdoptItem[] {
  const items: AdoptItem[] = [];
  const seen = new Set<string>();
  const dirs = [
    path.join(projectRoot, '.qoder', 'rules'),
    path.join(homeDir, '.qoder', 'rules'),
  ];

  for (const dir of dirs) {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    for (const entry of safeReaddir(dir)) {
      if (!entry.toLowerCase().endsWith('.md')) continue;
      const abs = path.join(dir, entry);
      if (seen.has(abs)) continue;
      if (!existsSync(abs) || !statSync(abs).isFile()) continue;
      seen.add(abs);
      const content = safeRead(abs);
      if (!content) continue;
      // 规则文件通常一个文件即一条完整规则，整体作为一条；过长时按标题切分
      for (const chunk of extractEntries(content)) {
        items.push(makeItem('qoder', abs, chunk));
      }
    }
  }

  return items;
}

/* ------------------------------ 内部工具 ------------------------------ */

/** 归一化并校验来源列表，去重且只保留受支持项 */
function normalizeSources(raw: string[] | undefined): string[] {
  if (!Array.isArray(raw) || raw.length === 0) return [...KNOWN_SOURCES];
  const out: string[] = [];
  for (const value of raw) {
    const normalized = String(value).trim().toLowerCase();
    if ((KNOWN_SOURCES as readonly string[]).includes(normalized) && !out.includes(normalized)) {
      out.push(normalized);
    }
  }
  return out;
}

/** 构造 AdoptItem：截断正文到服务端上限，附建议分类 */
function makeItem(source: string, filePath: string, raw: string): AdoptItem {
  const trimmed = raw.trim();
  const content =
    trimmed.length > MAX_MEMORY_RAW_INPUT_LENGTH
      ? `${trimmed.slice(0, MAX_MEMORY_RAW_INPUT_LENGTH - 1)}…`
      : trimmed;
  return {
    source,
    filePath,
    content,
    suggestedCategory: guessCategory(content),
  };
}

/** 轻量启发式：判断建议分类（preference / fact / lesson） */
function guessCategory(content: string): MemoryCategory {
  const lower = content.toLowerCase();
  if (/(教训|踩坑|坑|避免|不要|禁止|pitfall|lesson|gotcha|never|don'?t)/.test(lower)) {
    return 'lesson';
  }
  if (/(偏好|希望|倾向|请|应该|建议|preference|prefer|always|should|please)/.test(lower)) {
    return 'preference';
  }
  return 'fact';
}

/**
 * 把 Markdown 切分为若干有意义条目。
 *
 * 以 1-3 级标题为分隔：每个标题连同其正文为一条；首个标题前的前言若足够长也单独成条。
 * 无标题时整体作为一条。过滤掉过短片段。
 */
function extractEntries(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const entries: string[] = [];
  let buffer: string[] = [];

  const flush = (): void => {
    const text = buffer.join('\n').trim();
    buffer = [];
    if (text.length >= MIN_ENTRY_LEN) {
      entries.push(text);
    }
  };

  for (const line of lines) {
    if (/^#{1,3}\s+\S/.test(line)) {
      flush();
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }
  flush();

  return entries;
}

/** 安全读文件：失败返回空串，不抛异常 */
function safeRead(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return '';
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

/** 取正文首行做摘要（截断） */
function summarize(content: string): string {
  const firstLine = content.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  const clean = firstLine.replace(/^#+\s*/, '').trim();
  return clean.length > PREVIEW_SUMMARY_LEN
    ? `${clean.slice(0, PREVIEW_SUMMARY_LEN)}…`
    : clean || '(空)';
}

/** 打印预览清单 */
function printPreview(items: AdoptItem[], projectRoot: string, homeDir: string): void {
  info('');
  info(`发现 ${items.length} 条待导入条目：`);
  const bySource = new Map<string, number>();
  items.forEach((item, index) => {
    bySource.set(item.source, (bySource.get(item.source) ?? 0) + 1);
    const rel = relPath(item.filePath, projectRoot, homeDir);
    info(
      `  ${String(index + 1).padStart(3, ' ')}. [${item.source}] ${item.suggestedCategory} · ${rel}`,
    );
    info(`        ${summarize(item.content)}`);
  });
  info('');
  const breakdown = [...bySource.entries()]
    .map(([source, count]) => `${source} ${count}`)
    .join(' · ');
  info(`来源分布：${breakdown}`);
}

/** 把绝对路径显示为相对项目根/家目录的紧凑形式 */
function relPath(abs: string, projectRoot: string, homeDir: string): string {
  if (abs.startsWith(projectRoot)) {
    return path.relative(projectRoot, abs) || abs;
  }
  if (abs.startsWith(homeDir)) {
    return `~/${path.relative(homeDir, abs)}`;
  }
  return abs;
}
