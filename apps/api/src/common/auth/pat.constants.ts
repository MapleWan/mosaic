/**
 * PAT（Personal Access Token）认证常量与限流策略。
 *
 * PAT 通道与浏览器会话完全隔离：
 * - Bearer token 即凭证，不走 CSRF 双提交；
 * - 独立限流维度（按 token），防止单设备失控刷写。
 */

import { createHash } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { PAT_PREFIX, PAT_THROTTLE_LIMIT, PAT_THROTTLE_TTL_MS } from '@maple/shared';
import type { ThrottleRouteOptions } from '../throttle/throttle-policy.js';
import { readHeader } from '../http/request-context.js';

export { PAT_THROTTLE_LIMIT, PAT_THROTTLE_TTL_MS };

/** PAT 端点限流：120 次/分钟/token */
export const PAT_THROTTLE: Record<string, ThrottleRouteOptions> = {
  default: {
    limit: PAT_THROTTLE_LIMIT,
    ttl: PAT_THROTTLE_TTL_MS,
    getTracker: patThrottleTracker,
  },
};

/**
 * 从请求对象中提取限流维度：
 * - PAT 请求（patTokenId 已挂载，即已过 PatGuard）→ pat:<tokenId>，按 token 单独计数；
 * - 全局 ThrottlerGuard 先于 PatGuard 执行，patTokenId 尚未挂载时从 Authorization 头识别：
 *   `Bearer msc_*` 前缀的请求取 token 的 SHA-256 前 16 位做桶键 pat:<hash>——
 *   哈希天然逐 token 维度且不泄露 token 内容（PAT 请求无 session cookie，
 *   viewer.user 也不存在，不能落进会话桶，否则全平台所有 PAT 请求共享一个 anonymous 桶）；
 * - 双通道端点（AnyAuthGuard）的会话请求 → user:<userId>，按用户分桶，
 *   避免所有会话用户挤在同一个 'unknown' 桶里互相挤兑；
 * - 均无 → anonymous（兜底，正常情况下登录守卫拦在前面）。
 */
export function patThrottleTracker(req: unknown): string {
  const reqLike = req as {
    patTokenId?: string;
    headers?: IncomingHttpHeaders;
    viewer?: { user?: { id?: string } } | null;
  } | null;

  const tokenId = reqLike?.patTokenId?.trim();
  if (tokenId) {
    return `pat:${tokenId}`;
  }

  // patTokenId 未挂载（guard 执行顺序：ThrottlerGuard → PatGuard）时，
  // 先按 Authorization 头识别 PAT：识别用 `Bearer ${PAT_PREFIX}` 前缀（与 PatGuard 一致），
  // 非 msc_ 形态的请求本身会被认证守卫拦下，落哪个桶无实际意义。
  const bearerScheme = 'Bearer ';
  const authorization = reqLike?.headers ? readHeader(reqLike.headers, 'authorization') : undefined;
  if (authorization?.startsWith(`Bearer ${PAT_PREFIX}`)) {
    // 与 PatGuard 同口径：token 含 msc_ 前缀（只去掉 scheme），哈希完整 token
    const token = authorization.slice(bearerScheme.length).trim();
    if (token) {
      // SHA-256 前 16 位：逐 token 分桶且不泄露 token 本身（与库内 tokenHash 同为全量 sha256，
      // 前缀截断仅用于分桶，16 字符 hex 足够避免碰撞）
      const tokenHash = createHash('sha256').update(token).digest('hex').slice(0, 16);
      return `pat:${tokenHash}`;
    }
  }

  const userId = reqLike?.viewer?.user?.id;
  return userId ? `user:${userId}` : 'anonymous';
}
