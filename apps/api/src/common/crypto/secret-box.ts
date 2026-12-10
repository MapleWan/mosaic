import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * 用户提交的 API Key 对称加密工具（AES-256-GCM）。
 *
 * 设计要点：
 * - 主密钥来自环境变量 LLM_CONFIG_SECRET，用 HKDF-SHA256 派生出实际的数据密钥（DEK），
 *   这样即使主密钥本身是口令，也能得到固定长度、用途隔离的密钥材料；
 * - 每次加密都用随机 IV，同样的明文不会产出相同密文；
 * - 密文带 auth tag，任何篡改在解密时都会被检出；
 * - 密文带版本前缀 v1，将来更换算法 / 派生参数时可并存两版。
 *
 * 说明：本项目此前只有 argon2id / HMAC / SHA-256，没有对称加密能力，
 * 保存 API Key 必须引入本模块；若 LLM_CONFIG_SECRET 未配置或过短，
 * 一律视为「未配置」并抛 SecretBoxUnavailableError，绝不静默明文落库。
 */

/** 主密钥的环境变量名 */
export const LLM_CONFIG_SECRET_ENV = 'LLM_CONFIG_SECRET';

/** 主密钥最小长度：低于此值视为未配置（拒绝静默使用弱密钥） */
export const LLM_CONFIG_SECRET_MIN_LENGTH = 32;

/** 密文版本前缀 */
const SECRET_VERSION = 'v1';

/** HKDF 参数：固定盐与 info，保证同一主密钥派生出稳定密钥 */
const HKDF_SALT = 'mosaic-llm-model-config';
const HKDF_INFO = 'api-key-v1';

const KEY_LENGTH = 32;
const IV_LENGTH = 12;

/** 服务端未配置可用主密钥 */
export class SecretBoxUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretBoxUnavailableError';
  }
}

/** 密文格式非法或校验失败（被篡改 / 主密钥不匹配） */
export class SecretBoxCorruptedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretBoxCorruptedError';
  }
}

/**
 * 读取主密钥材料；未配置、过短一律返回 null（调用方据此给出可操作的错误）。
 */
export function resolveSecretMaterial(): string | null {
  const raw = process.env[LLM_CONFIG_SECRET_ENV]?.trim();
  if (!raw) return null;
  if (raw.length < LLM_CONFIG_SECRET_MIN_LENGTH) return null;
  return raw;
}

/** 是否具备加密 / 解密能力 */
export function isSecretBoxConfigured(): boolean {
  return resolveSecretMaterial() !== null;
}

/** HKDF-SHA256 派生 32 字节数据密钥 */
function deriveKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(secret, 'utf8'),
      Buffer.from(HKDF_SALT, 'utf8'),
      Buffer.from(HKDF_INFO, 'utf8'),
      KEY_LENGTH,
    ),
  );
}

/**
 * 加密明文，输出 v1:<iv_b64>:<tag_b64>:<cipher_b64>。
 * secret 省略时读环境变量；缺失则抛 SecretBoxUnavailableError。
 */
export function encryptSecret(plaintext: string, secret = resolveSecretMaterial()): string {
  if (!secret) {
    throw new SecretBoxUnavailableError(
      `未配置 ${LLM_CONFIG_SECRET_ENV}，无法加密保存 API Key（至少 ${LLM_CONFIG_SECRET_MIN_LENGTH} 个字符）`,
    );
  }

  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    SECRET_VERSION,
    iv.toString('base64'),
    tag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

/**
 * 解密密文。格式非法、版本不认识或 tag 校验失败都抛 SecretBoxCorruptedError。
 */
export function decryptSecret(payload: string, secret = resolveSecretMaterial()): string {
  if (!secret) {
    throw new SecretBoxUnavailableError(
      `未配置 ${LLM_CONFIG_SECRET_ENV}，无法解密已保存的 API Key`,
    );
  }

  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== SECRET_VERSION) {
    throw new SecretBoxCorruptedError('密文格式不正确');
  }

  const [, ivPart, tagPart, dataPart] = parts;
  const iv = Buffer.from(ivPart, 'base64');
  const tag = Buffer.from(tagPart, 'base64');
  const data = Buffer.from(dataPart, 'base64');
  if (iv.length !== IV_LENGTH || tag.length !== 16) {
    throw new SecretBoxCorruptedError('密文格式不正确');
  }

  try {
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    throw new SecretBoxCorruptedError('密文校验失败，可能已被篡改或主密钥已更换');
  }
}

/**
 * 生成界面提示用的末 4 位；明文过短时返回 null（短 Key 不留痕）。
 */
export function buildSecretHint(plaintext: string): string | null {
  if (plaintext.length < 8) return null;
  return plaintext.slice(-4);
}
