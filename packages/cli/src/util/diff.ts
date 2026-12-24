/**
 * 行级 LCS diff（零依赖手写实现）。
 *
 * 设计约束：CLI 不引入外部依赖（新增 npm 包需更新锁文件），因此用经典的
 * 动态规划 LCS 求最长公共子序列，再回溯生成编辑脚本，按上下文行聚成分块。
 *
 * 性能护栏：DP 表为 O(n*m)，对 5 万字符上限的资产正文（数百至数千行）
 * 可接受；前后公共前后缀先 trim 掉，剩余行数超过 MAX_DIFF_ROWS 时降级为
 * 「统计摘要」，避免极端输入撑爆内存。
 *
 * 颜色：仅 TTY 输出启用 ANSI（管道/重定向时输出纯文本，避免乱码）。
 *   - 删除行：红   + 行：绿   上下文行：灰   hunk 头：青   文件头：加粗
 */

/** 上下文行数（每个 hunk 前后保留的公共行） */
const DEFAULT_CONTEXT = 3;
/** DP 内存护栏：trim 前后缀后剩余行数超过该值时降级为摘要输出 */
const MAX_DIFF_ROWS = 2500;
/** 摘要模式下最多展示的行数 */
const SUMMARY_MAX_ROWS = 40;

/* ------------------------------ ANSI ------------------------------ */

const useColor = process.stdout.isTTY === true;

const RESET = useColor ? '\u001b[0m' : '';
const DIM = useColor ? '\u001b[2m' : '';
const RED = useColor ? '\u001b[31m' : '';
const GREEN = useColor ? '\u001b[32m' : '';
const CYAN = useColor ? '\u001b[36m' : '';
const BOLD = useColor ? '\u001b[1m' : '';

function paint(text: string, color: string): string {
  return color ? `${color}${text}${RESET}` : text;
}

/* ------------------------------ 对外 API ------------------------------ */

export interface DiffRenderOptions {
  v1Label: string;
  v2Label: string;
  /** 每个 hunk 上下文行数，默认 3 */
  context?: number;
}

/**
 * 渲染两个版本的行级 diff（含文件头与 hunk 头）。
 * 两版内容一致时返回「无差异」提示，不输出空 diff。
 */
export function renderDiff(
  v1Content: string,
  v2Content: string,
  opts: DiffRenderOptions,
): string {
  const a = splitLines(v1Content);
  const b = splitLines(v2Content);
  const context = Math.max(0, opts.context ?? DEFAULT_CONTEXT);

  const head =
    `${paint(`--- ${opts.v1Label}`, BOLD)}\n` +
    `${paint(`+++ ${opts.v2Label}`, BOLD)}\n`;

  if (a.join('\n') === b.join('\n')) {
    return `${head}${paint('两个版本内容完全一致', DIM)}`;
  }

  // 去除公共前后缀，缩小 DP 规模
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  if (aMid.length + bMid.length > MAX_DIFF_ROWS) {
    return renderSummary(head, a, b, aMid, bMid);
  }

  const edits = diffEdits(aMid, bMid);
  return head + renderHunks(edits, prefix, context);
}

/* ------------------------------ LCS 核心 ------------------------------ */

/** 单行编辑操作 */
type Edit =
  | { kind: 'equal'; aIndex: number; bIndex: number; line: string }
  | { kind: 'delete'; aIndex: number; line: string }
  | { kind: 'insert'; bIndex: number; line: string };

/**
 * 对（已 trim 前后缀的）两段行序列计算编辑脚本。
 * LCS DP：table[i][j] = a[i..] 与 b[j..] 的最长公共子序列长度。
 * 用 Int32Array 一维化存储；相等时优先走 delete（与 GNU diff 习惯一致，
 * 让删除块出现在插入块之前）。
 */
function diffEdits(a: string[], b: string[]): Edit[] {
  const rows = a.length;
  const cols = b.length;
  const width = cols + 1;
  const table = new Int32Array((rows + 1) * (cols + 1));

  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + (j + 1)] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + (j + 1)]);
    }
  }

  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (a[i] === b[j]) {
      edits.push({ kind: 'equal', aIndex: i, bIndex: j, line: a[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + (j + 1)]) {
      edits.push({ kind: 'delete', aIndex: i, line: a[i] });
      i += 1;
    } else {
      edits.push({ kind: 'insert', bIndex: j, line: b[j] });
      j += 1;
    }
  }
  while (i < rows) {
    edits.push({ kind: 'delete', aIndex: i, line: a[i] });
    i += 1;
  }
  while (j < cols) {
    edits.push({ kind: 'insert', bIndex: j, line: b[j] });
    j += 1;
  }
  return edits;
}

/* ------------------------------ 渲染 ------------------------------ */

/**
 * 把编辑脚本按上下文聚合成 hunks 并渲染。
 *
 * @param edits 编辑脚本（作用于 mid 区段）
 * @param prefix 公共前缀行数（用于换算全局行号）
 * @param context 上下文行数
 */
function renderHunks(edits: Edit[], prefix: number, context: number): string {
  // 先标出每个 edit 是否进入输出（非 equal 一定输出；equal 仅当处于
  // 某个变更 ±context 范围内时输出）
  const changedIdx: number[] = [];
  edits.forEach((e, idx) => {
    if (e.kind !== 'equal') changedIdx.push(idx);
  });
  if (changedIdx.length === 0) {
    return paint('两个版本内容完全一致', DIM);
  }

  const inRange = new Uint8Array(edits.length);
  for (const idx of changedIdx) {
    const lo = Math.max(0, idx - context);
    const hi = Math.min(edits.length - 1, idx + context);
    for (let k = lo; k <= hi; k += 1) inRange[k] = 1;
  }

  // 连续 inRange 段聚成 hunk
  const out: string[] = [];
  let k = 0;
  while (k < edits.length) {
    if (!inRange[k]) {
      k += 1;
      continue;
    }
    let end = k;
    while (end + 1 < edits.length && inRange[end + 1]) {
      end += 1;
    }
    out.push(renderHunk(edits, k, end, prefix));
    k = end + 1;
  }
  return out.join('');
}

/** 渲染单个 hunk（含 @@ 头） */
function renderHunk(edits: Edit[], start: number, end: number, prefix: number): string {
  const lines: string[] = [];

  // hunk 头：取区间内首个 delete/insert 的源行号与目标行号
  let aStart = -1;
  let bStart = -1;
  let aCount = 0;
  let bCount = 0;
  for (let idx = start; idx <= end; idx += 1) {
    const e = edits[idx];
    if (e.kind !== 'insert') {
      if (aStart < 0) aStart = e.aIndex;
      aCount += 1;
    }
    if (e.kind !== 'delete') {
      if (bStart < 0) bStart = e.bIndex;
      bCount += 1;
    }
  }
  // 1-based 全局行号（aStart/bStart 为 -1 说明区间全是单侧变更，另一侧从上一行起）
  const aHead = aStart < 0 ? 0 : aStart + prefix + 1;
  const bHead = bStart < 0 ? 0 : bStart + prefix + 1;
  lines.push(paint(`@@ -${aHead},${aCount} +${bHead},${bCount} @@`, CYAN));

  for (let idx = start; idx <= end; idx += 1) {
    const e = edits[idx];
    if (e.kind === 'equal') {
      lines.push(`${paint(' ', DIM)}${paint(e.line, DIM)}`);
    } else if (e.kind === 'delete') {
      lines.push(paint(`-${e.line}`, RED));
    } else {
      lines.push(paint(`+${e.line}`, GREEN));
    }
  }
  return `${lines.join('\n')}\n`;
}

/** 内容过大时的降级输出：行数统计 + 头尾摘要 */
function renderSummary(
  head: string,
  a: string[],
  b: string[],
  aMid: string[],
  bMid: string[],
): string {
  const lines: string[] = [
    head,
    paint(
      `（差异过大：变更区 ${aMid.length} → ${bMid.length} 行，已降级为摘要）`,
      DIM,
    ),
    '',
  ];
  const added = bMid.length;
  const removed = aMid.length;
  lines.push(`变更规模：删除约 ${removed} 行，新增约 ${added} 行`);
  lines.push('');
  lines.push(paint(`--- 前 ${SUMMARY_MAX_ROWS} 行（旧版变更区）`, RED));
  lines.push(...aMid.slice(0, SUMMARY_MAX_ROWS).map((l) => paint(`-${l}`, RED)));
  lines.push('');
  lines.push(paint(`+++ 前 ${SUMMARY_MAX_ROWS} 行（新版变更区）`, GREEN));
  lines.push(...bMid.slice(0, SUMMARY_MAX_ROWS).map((l) => paint(`+${l}`, GREEN)));
  return `${lines.join('\n')}\n`;
}

/**
 * 按行切分（容忍 CRLF）。
 * 结尾换行符不产生额外空行元素——「有无尾换行」的差异对终端 diff 是噪音，
 * 两种写法视为同一行序列。
 */
function splitLines(content: string): string[] {
  if (content.length === 0) return [];
  const raw = content.split(/\r?\n/);
  if (raw.length > 1 && raw[raw.length - 1] === '') {
    raw.pop();
  }
  return raw;
}
