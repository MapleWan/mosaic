/**
 * PATCH 语义工具：区分「未提供」与「显式提供」。
 *
 * 背景（数据丢失级缺陷）：入参 schema 上的 .default() 会在 parse 时给**缺失的键**补值，
 * 服务层因此无法区分「客户端没传正文」和「客户端把正文清空了」，
 * 前者会被当成后者写库——PATCH { status: 'published' } 之后正文变空串。
 *
 * 三层防线：
 * 1) 更新 schema 从「无默认值」的字段基座派生（packages/shared/src/posts.ts）
 * 2) ZodValidationPipe 把请求体里真实出现过的键挂到解析结果上（不可枚举 symbol，不参与序列化）
 * 3) 服务层用 selectProvidedFields 与真实键集取交集：即使 schema 被人改回带默认值，
 *    注入值也不会写进数据库
 *
 * 判定口径永远是 `value !== undefined`，不是 falsy：
 * 空串 / 0 / false 都是合法业务值，必须能写库。
 */

const PROVIDED_FIELD_KEYS = Symbol.for('maple.provided-field-keys');

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 由 ZodValidationPipe 调用：记录请求体里真正出现过的键。
 * 用不可枚举 symbol 承载，既不改变可枚举属性，也不会出现在 JSON 序列化结果里。
 */
export function markProvidedFields<T>(parsed: T, rawBody: unknown): T {
  if (!isPlainObject(parsed) || !isPlainObject(rawBody)) {
    return parsed;
  }

  try {
    Object.defineProperty(parsed, PROVIDED_FIELD_KEYS, {
      value: new Set(Object.keys(rawBody)),
      enumerable: false,
      configurable: true,
      writable: false,
    });
  } catch {
    // 冻结对象等极端情况：退化成「只按 undefined 判定」，不阻断主流程
  }

  return parsed;
}

/** 读取 markProvidedFields 记录的键集；未经校验管道解析的入参返回 null（表示信息缺失） */
export function providedFieldKeys(input: unknown): ReadonlySet<string> | null {
  if (!isPlainObject(input)) {
    return null;
  }

  const keys = (input as Record<symbol, unknown>)[PROVIDED_FIELD_KEYS];
  return keys instanceof Set ? (keys as ReadonlySet<string>) : null;
}

/**
 * 只保留「显式提供」的字段，供更新路径直接写库：
 * - undefined 一律视为未提供，不写库
 * - 若入参经 ZodValidationPipe 解析，再与请求体真实键集取交集，剥离 schema 注入的默认值
 *
 * 注意：不要用 spread 把整个 input 写进 Prisma data，那会把未提供的字段一并覆盖。
 */
export function selectProvidedFields<T extends object>(input: T): Partial<T> {
  const provided = providedFieldKeys(input);
  const selected: Partial<T> = {};

  for (const key of Object.keys(input) as (keyof T & string)[]) {
    const value = input[key];
    if (value === undefined) {
      continue;
    }
    if (provided && !provided.has(key)) {
      continue;
    }
    (selected as Record<string, unknown>)[key] = value;
  }

  return selected;
}
