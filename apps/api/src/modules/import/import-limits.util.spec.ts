import { describe, expect, it } from 'vitest';
import {
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_FILES,
  IMPORT_MAX_TOTAL_BYTES,
  assertImportFileBatch,
} from './import-limits.util.js';

const KB = 1024;
const MB = 1024 * KB;

function file(name: string, size = 1 * KB): { originalname: string; size: number } {
  return { originalname: name, size };
}

function expectBadRequest(run: () => void): void {
  try {
    run();
    throw new Error('应当抛出 400');
  } catch (error) {
    const response = (error as { getResponse?: () => unknown }).getResponse?.();
    expect((error as { getStatus?: () => number }).getStatus?.()).toBe(400);
    expect(response).toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
  }
}

describe('assertImportFileBatch：数量 / 扩展名 / 单文件 1MB / 总量 8MB', () => {
  it('正常批次通过（1MB 单文件与 8MB 总量边界均放行）', () => {
    expect(() => assertImportFileBatch([file('a.md'), file('b.markdown')])).not.toThrow();
    expect(() =>
      assertImportFileBatch(Array.from({ length: 8 }, (_, i) => file(`${i}.md`, 1 * MB))),
    ).not.toThrow();
  });

  it('空批次 → 400', () => {
    expectBadRequest(() => assertImportFileBatch([]));
  });

  it('超过 50 个文件 → 400', () => {
    const files = Array.from({ length: IMPORT_MAX_FILES + 1 }, (_, i) => file(`${i}.md`));
    expectBadRequest(() => assertImportFileBatch(files));
  });

  it('非 Markdown 扩展名 → 400', () => {
    expectBadRequest(() => assertImportFileBatch([file('a.txt')]));
  });

  it('单文件超过 1MB → 400（1MB + 1 字节即拒绝）', () => {
    expectBadRequest(() =>
      assertImportFileBatch([file('big.md', IMPORT_MAX_FILE_BYTES + 1)]),
    );
  });

  it('单文件都合规但总量超过 8MB → 400（二次校验）', () => {
    const files = Array.from({ length: 9 }, (_, i) => file(`${i}.md`, 1 * MB));
    expect(files.reduce((sum, item) => sum + item.size, 0)).toBeGreaterThan(
      IMPORT_MAX_TOTAL_BYTES,
    );
    expectBadRequest(() => assertImportFileBatch(files));
  });

  it('总量边界：8MB 整放行，8MB + 1 字节拒绝', () => {
    const full = Array.from({ length: 8 }, (_, i) => file(`${i}.md`, 1 * MB));
    expect(() => assertImportFileBatch(full)).not.toThrow();
    expectBadRequest(() => assertImportFileBatch([...full, file('extra.md', 1)]));
  });
});
