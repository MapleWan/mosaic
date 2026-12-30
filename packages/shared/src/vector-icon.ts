import { z } from 'zod';

// 只接收路径和颜色。按 SVG 命令核对参数组，避免错误路径在预览中悄悄消失。
const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, C: 6, S: 4, A: 7, Z: 0 };

function validPath(d: string): boolean {
  if (d.length > 768 || !/^[Mm]/.test(d) || !/^[\d., +\-MmLlHhVvQqTtCcSsAaZz]+$/.test(d)) return false;
  let drawn = false;
  for (const group of d.split(/(?=[a-z])/i)) {
    const command = group[0].toUpperCase();
    const args = group.slice(1).trim();
    const size = arity[command];
    if (!size) {
      if (args) return false;
      continue;
    }
    if (!args || /^,|,$|,\s*,/.test(args)) return false;
    const values = args.replace(/([+-])/g, ' $1').trim().split(/[ ,]+/);
    if (values.length % size || values.some(v => !(Math.abs(Number(v)) <= 1024))) return false;
    if (command === 'A') {
      for (let i = 0; i < values.length; i += 7) {
        if (!/^[01]$/.test(values[i+3]) || !/^[01]$/.test(values[i+4])) return false;
      }
    }
    if (command !== 'M' || values.length > 2) drawn = true;
  }
  return drawn;
}

export const VectorIconSchema = z.array(z.strictObject({
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  d: z.string().trim().max(768).refine(validPath),
})).min(1).max(8);
export type VectorIcon = z.infer<typeof VectorIconSchema>;

export const GenerateIconInputSchema = z.object({ prompt: z.string().trim().min(1).max(400) });
export type GenerateIconInput = z.infer<typeof GenerateIconInputSchema>;

function tile(name: string, fill: string, d: string) {
  return { name, icon: [
    { fill, d: 'M9 1 H23 Q31 1 31 9 V23 Q31 31 23 31 H9 Q1 31 1 23 V9 Q1 1 9 1Z' },
    { fill: '#ffffff', d },
  ] };
}

export const iconPresets = [
  tile('山峰', '#387c79', 'M4 23L13 8L18 17L21 12L28 23Z'),
  tile('代码', '#5066bb', 'M12 9L5 16L12 23L14 21L9 16L14 11Z M20 9L27 16L20 23L18 21L23 16L18 11Z'),
  tile('星芒', '#8759b4', 'M16 4Q17 15 28 16Q17 17 16 28Q15 17 4 16Q15 15 16 4Z'),
  tile('书页', '#bd624b', 'M6 8Q11 7 15 10V24Q11 21 6 22Z M26 8Q21 7 17 10V24Q21 21 26 22Z'),
  tile('闪电', '#c57b20', 'M18 4L7 18H15L13 28L25 13H17Z'),
  tile('新芽', '#558453', 'M8 24Q4 9 25 6Q26 24 11 24L21 11Z'),
  tile('立方体', '#397fa8', 'M6 10L16 5L26 10L16 15Z M6 12L15 17V27L6 22Z M26 12L17 17V27L26 22Z'),
  tile('月亮', '#434771', 'M18 6A10 10 0 1 0 26 20A9 9 0 0 1 18 6Z'),
  tile('爱心', '#ba5072', 'M16 26L7 17C1 9 11 4 16 11C21 4 31 9 25 17Z'),
  tile('图层', '#227d91', 'M4 12L16 6L28 12L16 18Z M4 17L7 15.5L16 20L25 15.5L28 17L16 23Z M4 22L7 20.5L16 25L25 20.5L28 22L16 28Z'),
  tile('旗帜', '#cb5638', 'M8 6H11V7C16 3 20 11 25 7V18C20 22 16 14 11 18V26H8Z'),
  tile('终端', '#425468', 'M7 10L9 8L17 16L9 24L7 22L13 16Z M16 21H25V24H16Z'),
];
