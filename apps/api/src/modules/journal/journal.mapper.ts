import type {
  DailyEntryDto,
  DailyTemplateDto,
  DailyTodoTemplateDto,
  TodoItemDto,
} from '@maple/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { dayKey } from './day.util.js';
import { readTemplateItems } from './todo-template.util.js';

export const TODO_SELECT = {
  id: true,
  text: true,
  done: true,
  doneAt: true,
  sortOrder: true,
  startTime: true,
  endTime: true,
} as const;

/**
 * 待办排序必须以可变数组类型声明：`as const` 会把内联数组冻结成 readonly，
 * Prisma 的 DailyEntry$todosArgs 不接受 readonly 数组，select 会整体失效。
 */
const TODO_ORDER_BY: Prisma.TodoItemOrderByWithRelationInput[] = [
  { sortOrder: 'asc' },
  { createdAt: 'asc' },
];

/** 当日待办随 entry 一起读出，顺序：sortOrder 升序，其次创建时间 */
export const ENTRY_SELECT = {
  id: true,
  day: true,
  contentMd: true,
  checkedIn: true,
  updatedAt: true,
  templateId: true,
  todos: {
    select: TODO_SELECT,
    orderBy: TODO_ORDER_BY,
  },
} as const;

export const TEMPLATE_SELECT = {
  id: true,
  name: true,
  contentMd: true,
  isDefault: true,
} as const;

export const TODO_TEMPLATE_SELECT = {
  id: true,
  name: true,
  items: true,
  isDefault: true,
} as const;

export type TodoRecord = Prisma.TodoItemGetPayload<{ select: typeof TODO_SELECT }>;
export type EntryRecord = Prisma.DailyEntryGetPayload<{ select: typeof ENTRY_SELECT }>;
export type TemplateRecord = Prisma.DailyTemplateGetPayload<{ select: typeof TEMPLATE_SELECT }>;
export type TodoTemplateRecord = Prisma.DailyTodoTemplateGetPayload<{
  select: typeof TODO_TEMPLATE_SELECT;
}>;

export function toTodoDto(todo: TodoRecord): TodoItemDto {
  return {
    id: todo.id,
    text: todo.text,
    done: todo.done,
    doneAt: todo.doneAt ? todo.doneAt.toISOString() : null,
    sortOrder: todo.sortOrder,
    startTime: todo.startTime ?? null,
    endTime: todo.endTime ?? null,
  };
}

export function toEntryDto(entry: EntryRecord): DailyEntryDto {
  return {
    id: entry.id,
    // @db.Date 读出的是 UTC 零点，用 dayKey 取日历日，避免时区偏移
    day: dayKey(entry.day),
    contentMd: entry.contentMd,
    checkedIn: entry.checkedIn,
    updatedAt: entry.updatedAt.toISOString(),
    templateId: entry.templateId,
    todos: entry.todos.map(toTodoDto),
  };
}

export function toTemplateDto(template: TemplateRecord): DailyTemplateDto {
  return {
    id: template.id,
    name: template.name,
    contentMd: template.contentMd,
    isDefault: template.isDefault,
  };
}

export function toTodoTemplateDto(template: TodoTemplateRecord): DailyTodoTemplateDto {
  return {
    id: template.id,
    name: template.name,
    // Json 列读出来是 unknown，交给纯函数过滤脏数据
    items: readTemplateItems(template.items),
    isDefault: template.isDefault,
  };
}
