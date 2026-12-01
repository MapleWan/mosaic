/**
 * 自动保存的乐观并发判定（纯函数，便于单测）。
 *
 * 客户端提交编辑时带上「最后一次读到的 updatedAt」，
 * 与库内当前值不一致说明期间被其它窗口 / 设备改过，必须拒绝并让前端重新载入。
 */

export const AUTOSAVE_CONFLICT_MESSAGE = '文章已在其它窗口更新，请重新载入后再编辑';

/** updatedAt 精度到毫秒；非法时间串一律视为冲突，绝不覆盖更新内容 */
export function isAutosaveConflict(storedUpdatedAt: Date, clientUpdatedAt: string): boolean {
  const clientTime = Date.parse(clientUpdatedAt);
  if (Number.isNaN(clientTime)) {
    return true;
  }

  return storedUpdatedAt.getTime() !== clientTime;
}

/** 把客户端传入的 updatedAt 解析成用于条件更新的 Date；非法返回 null */
export function parseAutosaveUpdatedAt(clientUpdatedAt: string): Date | null {
  const clientTime = Date.parse(clientUpdatedAt);
  return Number.isNaN(clientTime) ? null : new Date(clientTime);
}

/** applyAutosave 只需要这两个 Prisma 方法，便于用内存假实现穷举并发 */
export interface AutosaveStore {
  updateMany(args: {
    where: { id: string; updatedAt: Date };
    data: Record<string, unknown>;
  }): Promise<{ count: number }>;
  findUnique(args: {
    where: { id: string };
    select: { updatedAt: true };
  }): Promise<{ updatedAt: Date } | null>;
}

export type AutosaveResult =
  | { ok: true; updatedAt: Date }
  | { ok: false; missing: true }
  | { ok: false; missing: false; conflict: true; latestUpdatedAt: Date };

/**
 * 原子乐观锁：把「比对 updatedAt」与「写入」合并成一条条件 UPDATE，
 * 避免 check-then-act 在并发下两个请求都通过检查、后者静默覆盖前者。
 *
 * - count === 1：成功，回读新的 updatedAt 给客户端
 * - count === 0：要么行不存在，要么 updatedAt 已变化（真冲突）
 */
export async function applyAutosave(
  store: AutosaveStore,
  id: string,
  expectedUpdatedAt: Date,
  data: Record<string, unknown>,
): Promise<AutosaveResult> {
  const updated = await store.updateMany({
    where: { id, updatedAt: expectedUpdatedAt },
    data,
  });

  if (updated.count === 1) {
    const row = await store.findUnique({ where: { id }, select: { updatedAt: true } });
    if (!row) {
      return { ok: false, missing: true };
    }
    return { ok: true, updatedAt: row.updatedAt };
  }

  const latest = await store.findUnique({ where: { id }, select: { updatedAt: true } });
  if (!latest) {
    return { ok: false, missing: true };
  }
  return { ok: false, missing: false, conflict: true, latestUpdatedAt: latest.updatedAt };
}

export type AutosaveField = 'title' | 'summary' | 'contentMd';

/** 只返回客户端显式传入的字段，未传字段保持库内原值 */
export function pickAutosaveFields(input: {
  title?: string;
  summary?: string;
  contentMd?: string;
}): AutosaveField[] {
  const fields: AutosaveField[] = [];
  if (input.title !== undefined) {
    fields.push('title');
  }
  if (input.summary !== undefined) {
    fields.push('summary');
  }
  if (input.contentMd !== undefined) {
    fields.push('contentMd');
  }
  return fields;
}
