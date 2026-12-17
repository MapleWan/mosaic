import type { DailyTodoTemplateItem } from '@maple/shared';

/**
 * 待办模板的纯函数：读出 / 规范化模板条目，并算出「套用到某天时该新增哪些」。
 *
 * 套用语义（追加而非覆盖）：模板条目逐条追加到当天待办末尾；当天已经存在
 * 「文本与时间段都相同、且未完成」的待办则跳过，避免点两次就堆叠；同名但已完成的
 * 会再补一条——固定事项今天做完了，明天（或再套一次）照样要重新做。
 *
 * 判重键包含时间段：同一个模板里「09:00 晨会」和「10:30 晨会」是两条不同的安排，
 * 不会互相吞掉；只有完全相同的一条才跳过。
 */

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export type TemplateTodoItem = DailyTodoTemplateItem;

export type ExistingTodo = {
  text: string;
  done: boolean;
  startTime?: string | null;
  endTime?: string | null;
};

function readTime(value: unknown): string | null {
  return typeof value === 'string' && TIME_PATTERN.test(value) ? value : null;
}

/**
 * 读出 Json 列里的模板条目。
 * 兼容旧的纯字符串数组（早期版本 items 是 string[]），脏数据直接丢弃。
 */
export function readTemplateItems(value: unknown): TemplateTodoItem[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const items: TemplateTodoItem[] = [];
  for (const raw of value) {
    if (typeof raw === 'string') {
      const text = raw.trim();
      if (text) {
        items.push({ text, startTime: null, endTime: null });
      }
      continue;
    }

    if (raw && typeof raw === 'object') {
      const record = raw as Record<string, unknown>;
      const text = typeof record.text === 'string' ? record.text.trim() : '';
      if (text) {
        items.push({ text, startTime: readTime(record.startTime), endTime: readTime(record.endTime) });
      }
    }
  }

  return items;
}

/** 判重键：文本 + 时间段（都规范化后） */
function todoKey(item: TemplateTodoItem): string {
  return `${item.text}\u0000${item.startTime ?? ''}\u0000${item.endTime ?? ''}`;
}

/**
 * 规范化并保留条目上的扩展字段（批量新建时用于透传 done）。
 * 去首尾空格、丢掉空文本、按「文本 + 时间段」去重（保留首次出现的顺序）。
 */
function normalizeItems<T extends TemplateTodoItem>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const raw of items) {
    const text = raw.text.trim();
    if (!text) {
      continue;
    }

    // 展开 raw 以保留 T 上的附加字段（模板路径没有附加字段，结果与原实现一致）
    const item: T = {
      ...raw,
      text,
      startTime: raw.startTime ?? null,
      endTime: raw.endTime ?? null,
    };
    const key = todoKey(item);
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(item);
  }

  return result;
}

/** 规范化：去首尾空格、丢掉空文本、按「文本 + 时间段」去重（保留首次出现的顺序），不携带任何扩展字段 */
export function normalizeTemplateItems(items: readonly TemplateTodoItem[]): TemplateTodoItem[] {
  return normalizeItems(items).map(({ text, startTime, endTime }) => ({
    text,
    startTime,
    endTime,
  }));
}

/**
 * 套用计划：返回需要新建的条目与因「当天已有完全相同的未完成待办」而跳过的条数。
 * 模板内部的重复条目在 normalize 阶段就已合并，不计入 skipped。
 */
export function planTemplateTodos<T extends TemplateTodoItem>(
  items: readonly T[],
  existing: readonly ExistingTodo[],
): { toCreate: T[]; skipped: number } {
  const openKeys = new Set(
    existing
      .filter((todo) => !todo.done)
      .map((todo) =>
        todoKey({
          text: todo.text.trim(),
          startTime: todo.startTime ?? null,
          endTime: todo.endTime ?? null,
        }),
      ),
  );

  const toCreate: T[] = [];
  let skipped = 0;

  for (const item of normalizeItems(items)) {
    if (openKeys.has(todoKey(item))) {
      skipped += 1;
      continue;
    }
    toCreate.push(item);
  }

  return { toCreate, skipped };
}
