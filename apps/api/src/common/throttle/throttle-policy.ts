/**
 * 限流策略：纯函数 + 常量（不依赖 DI，便于单测）。
 *
 * 背景（残余风险 F1，已实测）：整栈形态下 Next 的 rewrites 代理（httpxy 未开 xfwd）
 * 只会「透传」客户端自带的 X-Forwarded-For，不会追加真实客户端 IP。
 * 因此只要信任该头（TRUST_PROXY=1），req.ip 就等于攻击者可控的字符串，
 * 换一个伪造 XFF 就是一个新限流桶，登录 5/min 与分享解锁 10/min 形同虚设；
 * 而不信任该头时 req.ip 恒为 Next 容器的 socket 地址，全站共用单桶。
 *
 * 结论：限流键不能依赖「拿不到可信来源」的 IP。
 * - 登录：按 username（trim + lowercase）计数，伪造 XFF / 换 IP 都无法分桶；
 * - 分享解锁：按 token 计数，每个分享链接各自 10/min；
 * - 其余写操作仍以 IP 兜底；高频只读（图片、健康检查）直接豁免全局限流，
 *   避免匿名浏览图片把单桶打满。
 */

import { AGENT_LIMITS } from '@maple/shared';
import type { ExecutionContext } from '@nestjs/common';

/** 全局限流默认值：次 / 60s，可由 THROTTLE_GLOBAL_LIMIT 覆盖 */
export const DEFAULT_GLOBAL_THROTTLE_LIMIT = 100;

/** 全局限流窗口固定 60s（与历史行为一致） */
export const GLOBAL_THROTTLE_TTL_MS = 60_000;

/** 登录：5 次 / 分钟 / username */
export const LOGIN_THROTTLE_TTL_MS = 60_000;
export const LOGIN_THROTTLE_LIMIT = 5;

/** 分享解锁：10 次 / 分钟 / token */
export const SHARE_UNLOCK_THROTTLE_TTL_MS = 60_000;
export const SHARE_UNLOCK_THROTTLE_LIMIT = 10;

/**
 * 缺省 / 非法维度统一落到这个常量桶：
 * 既不放过「不传维度就不限流」，也不与任何真实取值混淆（真实值带 `username:` / `token:` 前缀）。
 */
export const FALLBACK_THROTTLE_KEY = 'unknown';

/**
 * 单个维度取值的最大长度。请求体上限 12MB，
 * 不能让它成为哈希 / 内存放大的载体；超长部分直接截断（只有站长一个账号，合并桶无副作用）。
 */
const MAX_TRACKER_VALUE_LENGTH = 200;

/**
 * 解析 THROTTLE_GLOBAL_LIMIT：只接受纯十进制正整数，其余（空 / 0 / 负数 / 小数 / 乱码）
 * 一律回落到默认 100，避免配置写错就把站点或限流本身关掉。
 */
export function resolveGlobalThrottleLimit(raw: string | undefined | null): number {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) {
    return DEFAULT_GLOBAL_THROTTLE_LIMIT;
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return DEFAULT_GLOBAL_THROTTLE_LIMIT;
  }

  return parsed;
}

/** 从 req.body / req.params 里取字符串字段：非字符串、空白、超长都归一化 */
function readStringField(source: unknown, key: string): string | undefined {
  if (typeof source !== 'object' || source === null) {
    return undefined;
  }

  const value = (source as Record<string, unknown>)[key];
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  return trimmed.length > MAX_TRACKER_VALUE_LENGTH
    ? trimmed.slice(0, MAX_TRACKER_VALUE_LENGTH)
    : trimmed;
}

/**
 * 登录限流键：`username:<trim + lowercase>`。
 * - 不含 IP：伪造 X-Forwarded-For 无法分桶（同一账号永远落在同一个桶）；
 * - 用户名彼此独立：多个账号（或攻击者轮换账号）不会互相挤占；
 * - 缺失 / 非字符串（例如换 content-type 让 body 不解析）：退化为常量桶。
 */
export function loginThrottleTracker(req: unknown): string {
  const body = (req as { body?: unknown } | null | undefined)?.body;
  const username = readStringField(body, 'username')?.toLowerCase();
  return `username:${username ?? FALLBACK_THROTTLE_KEY}`;
}

/**
 * 分享解锁限流键：`token:<token>`。
 * token 取自路由参数，客户端无法用伪造头换桶；不同分享链接互不影响。
 */
export function shareUnlockThrottleTracker(req: unknown): string {
  const params = (req as { params?: unknown } | null | undefined)?.params;
  const token = readStringField(params, 'token');
  return `token:${token ?? FALLBACK_THROTTLE_KEY}`;
}

/**
 * 智能体对话：10 次 / 分钟 / 用户。
 *
 * 与登录同构：不能依赖 IP（伪造 XFF 就能换桶），而智能体本来就必须登录，
 * `req.viewer.user.id` 是一个客户端无法伪造的稳定身份。上限取共享契约的默认口径，
 * 让前端「还能发几条」与服务端实际限流是同一个数字。
 */
export const AGENT_CHAT_THROTTLE_TTL_MS = 60_000;
export const AGENT_CHAT_THROTTLE_LIMIT = AGENT_LIMITS.chatPerMinute;

export function agentChatThrottleTracker(req: unknown): string {
  const userId = (req as { viewer?: { user?: { id?: string } } } | null | undefined)?.viewer?.user?.id;
  return `user:${userId?.trim() || FALLBACK_THROTTLE_KEY}`;
}

/** 挂到 POST /agents/chat */
export const AGENT_CHAT_THROTTLE: Record<string, ThrottleRouteOptions> = {
  default: {
    limit: AGENT_CHAT_THROTTLE_LIMIT,
    ttl: AGENT_CHAT_THROTTLE_TTL_MS,
    getTracker: agentChatThrottleTracker,
  },
};

/**
 * `@Throttle()` 的参数形态（见 @nestjs/throttler 的 ThrottlerMethodOrControllerOptions）。
 * 单独导出常量，控制器与集成测试共用同一份策略，避免两处漂移。
 */
export type ThrottleRouteOptions = {
  limit: number;
  ttl: number;
  getTracker?: (req: unknown, context: ExecutionContext) => string;
};

/** 登录：5 次 / 分钟 / username（挂到 POST /auth/login） */
export const LOGIN_THROTTLE: Record<string, ThrottleRouteOptions> = {
  default: {
    limit: LOGIN_THROTTLE_LIMIT,
    ttl: LOGIN_THROTTLE_TTL_MS,
    getTracker: loginThrottleTracker,
  },
};

/** 分享解锁：10 次 / 分钟 / token（挂到 POST /share/:token/unlock） */
export const SHARE_UNLOCK_THROTTLE: Record<string, ThrottleRouteOptions> = {
  default: {
    limit: SHARE_UNLOCK_THROTTLE_LIMIT,
    ttl: SHARE_UNLOCK_THROTTLE_TTL_MS,
    getTracker: shareUnlockThrottleTracker,
  },
};
