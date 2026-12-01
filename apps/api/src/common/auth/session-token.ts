import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 32 字节随机 token，base64url 便于放进 Cookie / URL */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** 32 字节随机 CSRF token */
export function generateCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

/** 会话 token 只以 SHA-256 形式入库，库泄露也无法复用 */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** 常量时间字符串比较，避免按字节提前返回泄露信息 */
export function constantTimeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return timingSafeEqual(leftBuffer, rightBuffer);
}

/** 双提交校验：Cookie 与请求头都存在且完全一致 */
export function isValidCsrfPair(
  cookieToken: string | undefined,
  headerToken: string | undefined,
): boolean {
  if (!cookieToken || !headerToken) {
    return false;
  }
  return constantTimeEqual(cookieToken, headerToken);
}
