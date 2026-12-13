import { z } from 'zod';
import { DateTimeStringSchema } from './common.js';

/**
 * 社交链接允许的协议：
 * - http/https 走外链（新窗口打开）；
 * - mailto/tel 交给系统应用处理（唤起邮件客户端 / 拨号）；
 * 其余协议（尤其 javascript:、data:）一律拒绝，避免 href 注入。
 */
export const SOCIAL_LINK_ALLOWED_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:'] as const;
export type SocialLinkProtocol = (typeof SOCIAL_LINK_ALLOWED_PROTOCOLS)[number];

export type SocialLinkUrlIssue = 'empty' | 'too_long' | 'invalid' | 'protocol';

export type SocialLinkUrlCheck =
  | { ok: true; url: string; protocol: SocialLinkProtocol; external: boolean }
  | { ok: false; issue: SocialLinkUrlIssue };

const SCHEME_RE = /^([a-zA-Z][a-zA-Z\d+\-.]*):/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** 形如 example.com / example.com:8080/path 的主机写法（无协议） */
const HOST_LIKE_RE = /^[A-Za-z0-9._-]+(:\d{1,5})?(\/[^\s]*)?$/;
const DOMAIN_RE = /^[^\s@]+\.[^\s@]{2,}$/;
/** http(s) 的主机部分：域名 / localhost / IP，可带端口 */
const HOST_RE = /^[A-Za-z0-9._~%-]+(:\d{1,5})?$/;

/**
 * 校验并归一化一条社交链接。
 *
 * - 写了协议：必须在白名单内，否则拒绝（javascript: / data: 直接挡掉）；
 * - 没写协议：
 *   - 形如邮箱 → 补成 mailto:；
 *   - 形如域名（含点、即有 TLD）/ 主机:端口 → 补成 https://；
 *   - 其余（如纯 QQ 号 / 微信号等无点标识）→ 视为无效，由上层作为纯文本联系方式原样保留。
 *
 * 实现刻意不依赖 URL 全局对象：共享包同时跑在浏览器与 Node，
 * 而它们的 TS lib 环境不同（Node 侧无 DOM lib）。
 */
export function checkSocialLinkUrl(raw: string): SocialLinkUrlCheck {
  const value = raw.trim();
  if (!value) return { ok: false, issue: 'empty' };
  if (value.length > 500) return { ok: false, issue: 'too_long' };

  const scheme = SCHEME_RE.exec(value)?.[1]?.toLowerCase();
  let candidate: string;
  let protocol: SocialLinkProtocol;

  if (scheme && (SOCIAL_LINK_ALLOWED_PROTOCOLS as readonly string[]).includes(`${scheme}:`)) {
    protocol = `${scheme}:` as SocialLinkProtocol;
    candidate = value;
  } else if (scheme && HOST_LIKE_RE.test(value)) {
    // 冒号是端口而不是协议头：example.com:8080/path
    protocol = 'https:';
    candidate = `https://${value}`;
  } else if (!scheme) {
    if (EMAIL_RE.test(value)) {
      protocol = 'mailto:';
      candidate = `mailto:${value}`;
    } else if (DOMAIN_RE.test(value)) {
      // 仅当含点（有 TLD）才当作域名补 https://；纯数字 QQ 号 / 微信号等无点标识不再被误判
      protocol = 'https:';
      candidate = `https://${value}`;
    } else {
      return { ok: false, issue: 'invalid' };
    }
  } else {
    return { ok: false, issue: 'protocol' };
  }

  const rest = candidate.slice(protocol.length);
  if (/\s/.test(rest)) return { ok: false, issue: 'invalid' };

  if (protocol === 'http:' || protocol === 'https:') {
    const host = /^\/\/([^/?#]+)/.exec(rest)?.[1];
    if (!host || !HOST_RE.test(host)) return { ok: false, issue: 'invalid' };
  } else if (!rest.trim()) {
    // mailto: / tel: 不能为空
    return { ok: false, issue: 'invalid' };
  }

  return {
    ok: true,
    url: candidate,
    protocol,
    external: protocol === 'http:' || protocol === 'https:',
  };
}

/**
 * 社交链接图标类型。
 *
 * - auto：按地址自动识别（github.com → GitHub、weixin.qq.com → 微信、
 *   qq.com → QQ），无法识别时退到 link；
 * - 其余为手动指定，用于微信号、QQ 号这类没有标准 URL 的联系方式。
 *
 * 注：历史上曾有独立的 'qqmail'（QQ 邮箱）类型，与普通 'mail' 只是图标不同、
 * 本质都是邮箱，已合并为 'mail'；旧数据里的 'qqmail' 由读 schema 容错降级。
 */
export const SOCIAL_LINK_ICONS = [
  'auto',
  'github',
  'wechat',
  'qq',
  'mail',
  'phone',
  'link',
] as const;
export type SocialLinkIcon = (typeof SOCIAL_LINK_ICONS)[number];

const WECHAT_DOMAINS = new Set(['weixin.qq.com', 'wechat.com', 'weixin.com']);

/**
 * 按地址自动识别图标类型（永远返回一个具体类型，不返回 auto）。
 *
 * 判定顺序有讲究：weixin.qq.com 是 qq.com 的子域，必须先判微信再判 QQ；
 * 邮箱（mailto:）统一归为 'mail'，不再按域名区分 QQ 邮箱。
 */
export function detectSocialLinkIcon(raw: string): SocialLinkIcon {
  const checked = checkSocialLinkUrl(raw);
  if (!checked.ok) return 'link';

  const { url, protocol } = checked;
  if (protocol === 'mailto:') return 'mail';
  if (protocol === 'tel:') return 'phone';

  const host = (/^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? '').toLowerCase();
  if (!host) return 'link';
  if (host === 'github.com' || host.endsWith('.github.com')) return 'github';
  if (WECHAT_DOMAINS.has(host) || host.endsWith('.weixin.qq.com')) return 'wechat';
  if (host === 'qq.com' || host.endsWith('.qq.com')) return 'qq';
  return 'link';
}

/**
 * 社交链接（读取用）。
 *
 * 读路径刻意宽松：只校验地址非空与长度。历史数据里可能存在任意字符串，
 * 若在这里加协议白名单，脏数据会让整组链接降级为空数组。
 * label 字段已废弃：zod object 默认 strip 未声明字段，历史 label 会被自动丢弃。
 */
export const SocialLinkSchema = z.object({
  url: z.string().min(1).max(500),
  // .catch(undefined)：历史数据可能存着已废弃的图标值（如 'qqmail'），
  // 读时降级为 undefined（前端按地址 auto 识别），避免整组链接因单字段脏数据被丢弃。
  icon: z.enum(SOCIAL_LINK_ICONS).optional().catch(undefined),
});
export type SocialLinkDto = z.infer<typeof SocialLinkSchema>;

/**
 * 社交链接（写入用）：原样保存用户填写的地址 / 联系方式，可选手动图标。
 *
 * 不再自动补全协议头写库（避免把 QQ 号拼成 https://QQ号）；库里存原始输入，
 * 渲染时再按地址判断是否可点击。仅拒绝危险协议（javascript: / data: 等）。
 */
export const SocialLinkInputSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((value) => {
      const checked = checkSocialLinkUrl(value);
      // 真正的链接（ok）与非 URL 的联系方式（invalid）都允许原样保存；只拦截危险协议
      return checked.ok || checked.issue !== 'protocol';
    }, { message: '不支持的链接协议' }),
  icon: z.enum(SOCIAL_LINK_ICONS).optional(),
});
export type SocialLinkInput = z.infer<typeof SocialLinkInputSchema>;

/** 站点设置（单行记录） */
export const SiteSettingsDtoSchema = z.object({
  siteTitle: z.string(),
  siteDescription: z.string(),
  aboutMd: z.string(),
  avatarImageId: z.string().nullable().optional(),
  socialLinks: z.array(SocialLinkSchema),
  /**
   * 智能体总开关：关闭时 /agents 相关端点一律 404，顶栏入口与右下角浮层不渲染。
   * 面向访客只暴露「有没有开」，不暴露内部用量与模型配置。
   */
  agentsEnabled: z.boolean(),
});
export type SiteSettingsDto = z.infer<typeof SiteSettingsDtoSchema>;

/** 更新站点设置：字段全部可选 */
export const UpdateSiteSettingsInputSchema = z.object({
  siteTitle: z.string().min(1).max(100).optional(),
  siteDescription: z.string().max(300).optional(),
  aboutMd: z.string().optional(),
  avatarImageId: z.string().nullable().optional(),
  socialLinks: z.array(SocialLinkInputSchema).max(20).optional(),
  agentsEnabled: z.boolean().optional(),
});
export type UpdateSiteSettingsInput = z.infer<typeof UpdateSiteSettingsInputSchema>;

/** sitemap 条目，只包含公开文章与公开页面 */
export const SitemapEntrySchema = z.object({
  url: z.string().min(1),
  lastModified: DateTimeStringSchema,
});
export type SitemapEntry = z.infer<typeof SitemapEntrySchema>;
