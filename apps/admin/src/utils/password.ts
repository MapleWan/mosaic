/**
 * 随机临时密码生成：管理员重置用户密码时的兜底手段。
 *
 * 字符集去掉易混淆字符（0/O、1/l/I），避免口述交付时听错。
 * 取值用 crypto.getRandomValues，并做拒绝采样避免取模偏差。
 */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

const DEFAULT_LENGTH = 12;
/** 防御性上限：正常 1~2 轮即可凑齐，任何意外都不会把主线程挂死 */
const MAX_ROUNDS = 100;

export function generateRandomPassword(length: number = DEFAULT_LENGTH): string {
  const chars: string[] = [];
  // 字符集长度 57 不是 256 的整数倍，末尾若干取值被拒绝采样丢弃
  const limit = 256 - (256 % ALPHABET.length);

  for (let round = 0; round < MAX_ROUNDS && chars.length < length; round += 1) {
    // 必须用 Uint8Array：取值范围与上面的 256 阈值对齐，
    // 换成 Uint32Array 会让几乎所有字节都被拒绝，循环永远填不满。
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte >= limit) continue;
      chars.push(ALPHABET[byte % ALPHABET.length]);
      if (chars.length === length) break;
    }
  }

  if (chars.length < length) {
    throw new Error('随机密码生成失败，请手动输入新密码');
  }

  return chars.join('');
}
