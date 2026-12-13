import { NOTE_COLORS, type NoteColor, type StickyNoteDto } from '@maple/shared';
import type { Prisma } from '../../generated/prisma/client.js';

export const NOTE_SELECT = {
  id: true,
  content: true,
  color: true,
  pinned: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type NoteRecord = Prisma.StickyNoteGetPayload<{ select: typeof NOTE_SELECT }>;

/** 库里 color 是普通字符串：脏值（历史 / 手工写入）读取时回落 plain，不让坏数据打爆契约 */
export function readNoteColor(raw: string): NoteColor {
  return (NOTE_COLORS as readonly string[]).includes(raw) ? (raw as NoteColor) : 'plain';
}

export function toNoteDto(note: NoteRecord): StickyNoteDto {
  return {
    id: note.id,
    content: note.content,
    color: readNoteColor(note.color),
    pinned: note.pinned,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  };
}
