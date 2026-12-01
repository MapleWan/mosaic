/**
 * Express `trust proxy` 配置解析（纯函数，便于单测）。
 *
 * 背景：API 在生产形态下位于 Next rewrites 之后，而 Next 的代理（httpxy）不追加
 * 真实客户端 IP —— 该头完全由客户端控制，无条件信任就等于把限流键交给攻击者。
 * 因此必须由部署方显式声明信任范围（TRUST_PROXY），未设置时一律不信任；
 * 只有在上游反向代理会「覆盖」（而非透传）X-Forwarded-For 时才能开启。
 *
 * 支持语义（与 Express 的 app.set('trust proxy', value) 一致）：
 * - 未设置 / '' / false / 0 / off / no → false（不信任任何代理头）
 * - true / on / yes → true（信任全部，仅限完全封闭的内网链路）
 * - 数字（如 '1'）→ 信任最近 N 跳代理
 * - 其余字符串（'loopback'、'10.0.0.0/8'、'loopback, 172.16.0.0/12'）原样交给 Express
 */
export type TrustProxySetting = boolean | number | string;

const FALSE_VALUES = new Set(['false', '0', 'off', 'no']);
const TRUE_VALUES = new Set(['true', 'on', 'yes']);

export function parseTrustProxy(raw: string | undefined | null): TrustProxySetting {
  const value = raw?.trim();
  if (!value) {
    return false;
  }

  const lower = value.toLowerCase();
  if (FALSE_VALUES.has(lower)) {
    return false;
  }
  if (TRUE_VALUES.has(lower)) {
    return true;
  }
  if (/^\d+$/.test(value)) {
    return Number(value);
  }

  return value;
}
