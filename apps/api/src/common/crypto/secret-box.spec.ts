import { describe, expect, it } from 'vitest';

import {
  buildSecretHint,
  decryptSecret,
  encryptSecret,
  LLM_CONFIG_SECRET_MIN_LENGTH,
  SecretBoxCorruptedError,
  SecretBoxUnavailableError,
} from './secret-box.js';

const SECRET = 'a'.repeat(LLM_CONFIG_SECRET_MIN_LENGTH);

describe('encryptSecret / decryptSecret', () => {
  it('加密后能原样解密', () => {
    const cipher = encryptSecret('sk-test-1234567890', SECRET);
    expect(cipher.startsWith('v1:')).toBe(true);
    expect(cipher).not.toContain('sk-test');
    expect(decryptSecret(cipher, SECRET)).toBe('sk-test-1234567890');
  });

  it('同一明文两次加密产出不同密文（随机 IV）', () => {
    const first = encryptSecret('sk-same', SECRET);
    const second = encryptSecret('sk-same', SECRET);
    expect(first).not.toBe(second);
    expect(decryptSecret(first, SECRET)).toBe('sk-same');
    expect(decryptSecret(second, SECRET)).toBe('sk-same');
  });

  it('密文被篡改时解密失败', () => {
    const cipher = encryptSecret('sk-secret', SECRET);
    const parts = cipher.split(':');
    // 翻转密文段的一个字符
    parts[3] = `${parts[3].startsWith('A') ? 'B' : 'A'}${parts[3].slice(1)}`;
    expect(() => decryptSecret(parts.join(':'), SECRET)).toThrow(SecretBoxCorruptedError);
  });

  it('密文格式非法时报错', () => {
    expect(() => decryptSecret('not-a-cipher', SECRET)).toThrow(SecretBoxCorruptedError);
    expect(() => decryptSecret('v2:a:b:c', SECRET)).toThrow(SecretBoxCorruptedError);
  });

  it('主密钥不匹配时报错', () => {
    const cipher = encryptSecret('sk-secret', SECRET);
    expect(() => decryptSecret(cipher, 'b'.repeat(LLM_CONFIG_SECRET_MIN_LENGTH))).toThrow(
      SecretBoxCorruptedError,
    );
  });

  it('未提供主密钥时报不可用错误', () => {
    expect(() => encryptSecret('sk-secret', '')).toThrow(SecretBoxUnavailableError);
    expect(() => decryptSecret('v1:a:b:c', '')).toThrow(SecretBoxUnavailableError);
  });
});

describe('buildSecretHint', () => {
  it('取末 4 位', () => {
    expect(buildSecretHint('sk-1234567890')).toBe('7890');
  });

  it('过短的明文不留痕', () => {
    expect(buildSecretHint('sk-123')).toBeNull();
  });
});
