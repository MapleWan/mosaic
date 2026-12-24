/**
 * 等宽终端表格渲染（零依赖手写对齐）。
 *
 * 中日韩字符与全角符号按 2 列宽计算，避免中文列错位。
 * 仅做纯文本对齐，不引入 ANSI（调用方可自行给整行上色，宽度按可见字符算）。
 */

/** 估算字符串在终端中的显示宽度（East Asian Width 简化实现） */
export function displayWidth(str: string): number {
  let width = 0;
  for (const ch of str) {
    const code = ch.codePointAt(0) ?? 0;
    width += isWide(code) ? 2 : 1;
  }
  return width;
}

/** 补齐到指定显示宽度的空格 */
function padEndDisplay(str: string, width: number): string {
  const pad = Math.max(0, width - displayWidth(str));
  return str + ' '.repeat(pad);
}

/** 截断到指定显示宽度（超宽字符不会被切断——中文按整字截） */
function truncateDisplay(str: string, width: number): string {
  if (displayWidth(str) <= width) return str;
  let out = '';
  let w = 0;
  for (const ch of str) {
    const cw = isWide(ch.codePointAt(0) ?? 0) ? 2 : 1;
    if (w + cw > width - 1) break;
    out += ch;
    w += cw;
  }
  return `${out}…`;
}

/**
 * 渲染对齐表格。
 *
 * @param headers 表头（列宽自动按内容最大显示宽计算，可传 {header, width} 固定列宽）
 * @param rows 数据行（与 headers 等长）
 */
export function formatTable(
  headers: Array<string | { header: string; width?: number }>,
  rows: string[][],
): string {
  const specs = headers.map((h) =>
    typeof h === 'string' ? { header: h, width: 0 } : { header: h.header, width: h.width ?? 0 },
  );

  // 固定列宽以调用方为准；未固定列取内容最大宽（含表头）
  for (let c = 0; c < specs.length; c += 1) {
    if (specs[c].width === 0) {
      let max = displayWidth(specs[c].header);
      for (const row of rows) {
        max = Math.max(max, displayWidth(row[c] ?? ''));
      }
      // 列间至少留 2 空格 + 1 安全余量
      specs[c].width = Math.min(max + 1, 60);
    }
  }

  const lines: string[] = [];
  lines.push(
    specs
      .map((s, c) => padEndDisplay(truncateDisplay(s.header, s.width), c === specs.length - 1 ? s.width : s.width + 2))
      .join('')
      .trimEnd(),
  );
  // 分隔线：与表头等宽
  lines.push(
    specs
      .map((s, c) => '─'.repeat(Math.max(1, s.width + (c === specs.length - 1 ? 0 : 2))))
      .join('')
      .trimEnd(),
  );
  for (const row of rows) {
    lines.push(
      specs
        .map((s, c) => padEndDisplay(truncateDisplay(row[c] ?? '', s.width), c === specs.length - 1 ? s.width : s.width + 2))
        .join('')
        .trimEnd(),
    );
  }
  return lines.join('\n');
}

/** East Asian Wide / Fullwidth 简化判定（覆盖常用 CJK 与全角区段） */
function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) || // Hangul Jamo
    (code >= 0x2e80 && code <= 0x303e) || // CJK 部首/符号
    (code >= 0x3041 && code <= 0x33ff) || // 假名等
    (code >= 0x3400 && code <= 0x4dbf) || // CJK 扩展 A
    (code >= 0x4e00 && code <= 0x9fff) || // CJK 基本区
    (code >= 0xa000 && code <= 0xa4cf) || // 彝文等
    (code >= 0xac00 && code <= 0xd7a3) || // 谚文
    (code >= 0xf900 && code <= 0xfaff) || // CJK 兼容
    (code >= 0xfe30 && code <= 0xfe4f) || // CJK 兼容形式
    (code >= 0xff00 && code <= 0xff60) || // 全角形式
    (code >= 0xffe0 && code <= 0xffe6) || // 全角符号
    (code >= 0x20000 && code <= 0x3fffd) // CJK 扩展 B+
  );
}
