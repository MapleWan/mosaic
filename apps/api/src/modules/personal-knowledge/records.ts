import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  PERSONAL_PAGE_SIZE, PERSONAL_TYPES, refKey, type PersonalItem,
  type PersonalQuery, type PersonalRef, type PersonalResults, type PersonalType,
} from '@maple/shared';
import { Prisma } from '../../generated/prisma/client.js';

type Db = Prisma.TransactionClient;
type RecordRow = PersonalRef & {
  title: string;
  body: string;
  day: string;
  space: string | null;
  spaceSlug: string | null;
  slug: string | null;
  draft: boolean | null;
};

// 所有入口共用此白名单。直接查本人原表，尚未建索引的草稿也可选，
// 不依赖向量服务，不触碰 knowledge_chunks、CLI 或智能体资产。
function records(type: PersonalType, userId: string) {
  const sql = Prisma.sql;
  // Prisma 的 timestamp 列存 UTC；日志的 DATE 则已经是上海自然日。
  const updated = sql`(r.updated_at + interval '8 hours')::date`;
  switch (type) {
    case 'post':
      return {
        table: sql`posts r JOIN spaces s ON s.id = r.space_id`,
        owner: sql`s.owner_id = ${userId}`,
        day: updated,
        title: sql`r.title`, body: sql`r.content_md`,
        extra: sql`s.name AS space, s.slug AS "spaceSlug", r.slug, r.status = 'draft' AS draft`,
      };
    case 'journal':
      return {
        table: sql`daily_entries r`, owner: sql`r.user_id = ${userId}`,
        day: sql`r.day`, title: sql`to_char(r.day, 'YYYY-MM-DD') || ' 日志'`,
        body: sql`r.content_md`,
      };
    case 'note':
      return {
        table: sql`sticky_notes r`, owner: sql`r.user_id = ${userId}`,
        day: updated, title: sql`left(split_part(btrim(r.content), chr(10), 1), 48)`,
        body: sql`r.content`,
      };
    case 'growth_memory':
      return {
        table: sql`growth_records r`,
        owner: sql`r.user_id = ${userId} AND r.data->>'kind' = 'memory'`,
        day: sql`(r.created_at + interval '8 hours')::date`,
        title: sql`r.data->>'title'`, body: sql`r.data->>'body'`,
      };
  }
}

function selectRows(type: PersonalType, userId: string, options: {
  query?: PersonalQuery; ids?: string[]; lock?: boolean;
}) {
  const source = records(type, userId);
  const { query, ids, lock } = options;
  const clauses = [source.owner];
  if (ids) clauses.push(Prisma.sql`r.id IN (${Prisma.join(ids)})`);
  if (query) {
    if (type === 'journal') clauses.push(Prisma.sql`r.content_md ~ '[^[:space:]]'`);
    if (query.from) clauses.push(Prisma.sql`${source.day} >= ${query.from}::date`);
    if (query.through) clauses.push(Prisma.sql`${source.day} <= ${query.through}::date`);
    if (query.q) {
      const pattern = '%' + query.q.replace(/[\\%_]/g, '\\$&') + '%';
      clauses.push(Prisma.sql`(${source.title} ILIKE ${pattern} OR ${source.body} ILIKE ${pattern})`);
    }
  }
  const extra = source.extra ?? Prisma.sql`NULL::text AS space, NULL::text AS "spaceSlug",
    NULL::text AS slug, NULL::boolean AS draft`;
  return Prisma.sql`
    SELECT ${type}::text AS type, r.id, ${source.title} AS title,
      left(${source.body}, 220) AS body,
      to_char(${source.day}, 'YYYY-MM-DD') AS day, r.updated_at,
      ${extra}
    FROM ${source.table}
    WHERE ${Prisma.join(clauses, ' AND ')}
    ${lock ? Prisma.sql`ORDER BY r.id FOR KEY SHARE OF r` : Prisma.empty}
  `;
}

export function toPersonalItem(row: RecordRow): PersonalItem {
  const encoded = encodeURIComponent(row.id);
  let href: string;
  switch (row.type) {
    case 'post':
      href = '/' + encodeURIComponent(row.spaceSlug!) + '/posts/' + encodeURIComponent(row.slug!);
      break;
    case 'journal': href = '/journal?day=' + row.day + '#journal-log-heading'; break;
    case 'note': href = '/journal/notes#note-' + encoded; break;
    case 'growth_memory': href = '/journal/review?view=memory#memory-' + encoded; break;
  }
  const excerpt = row.body.replace(/\s+/g, ' ').trim();
  return {
    type: row.type, id: row.id, title: row.title.trim() || '便笺',
    day: row.day, href,
    excerpt: excerpt.length > 115 ? excerpt.slice(0, 114).replace(/[\uD800-\uDBFF]$/, '') + '…' : excerpt,
    ...(row.type === 'post' ? { space: row.space!, draft: row.draft! } : {}),
  };
}

export async function findRecords(db: Db, userId: string, query: PersonalQuery): Promise<PersonalResults> {
  const types = query.type ? [query.type] : PERSONAL_TYPES;
  const parts = types.map((type) => selectRows(type, userId, { query }));
  const rows = await db.$queryRaw<RecordRow[]>(Prisma.sql`
    ${Prisma.join(parts, ' UNION ALL ')}
    ORDER BY day DESC, updated_at DESC, type, id
    LIMIT ${PERSONAL_PAGE_SIZE + 1} OFFSET ${(query.page - 1) * PERSONAL_PAGE_SIZE}
  `);
  return { items: rows.slice(0, PERSONAL_PAGE_SIZE).map(toPersonalItem), hasMore: rows.length > PERSONAL_PAGE_SIZE };
}

// 按种类批量读取，保持用户的选择顺序。写入前逐类锁定有效来源，
// 任何一个已删除、越权或类型不符的对象都使本次写入回滚。
export async function loadRecords(
  db: Db, userId: string, refs: PersonalRef[],
  options: { lock?: boolean; allowMissing?: boolean } = {},
): Promise<RecordRow[]> {
  const found = new Map<string, RecordRow>();
  for (const type of PERSONAL_TYPES) {
    const ids = refs.filter((ref) => ref.type === type).map((ref) => ref.id);
    if (!ids.length) continue;
    const rows = await db.$queryRaw<RecordRow[]>(selectRows(type, userId, { ...options, ids }));
    for (const row of rows) {
      found.set(refKey(row), row);
    }
  }
  const ordered = refs.flatMap((ref) => found.get(refKey(ref)) ?? []);
  if (!options.allowMissing && ordered.length !== refs.length) {
    throw new NotFoundException('有记录已删除或不可用，请刷新后重新选择');
  }
  return ordered;
}

export async function addReferences(
  tx: Db, userId: string, source: PersonalRef, targets: PersonalRef[],
) {
  if (targets.some((target) => refKey(source) === refKey(target))) {
    throw new BadRequestException('不能关联自身');
  }
  await loadRecords(tx, userId, [source, ...targets], { lock: true });
  return tx.knowledgeLink.createMany({
    data: targets.map((target) => ({
      userId, sourceType: source.type, sourceId: source.id,
      targetType: target.type, targetId: target.id,
    })),
    skipDuplicates: true,
  });
}
