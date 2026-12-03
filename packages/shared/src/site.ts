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
 *   - 形如域名 / 主机:端口 → 补成 https://；
 *   - 其余 → 视为无效。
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
    } else if (HOST_LIKE_RE.test(value) || DOMAIN_RE.test(value)) {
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
 * - auto：按地址自动识别（github.com → GitHub、@qq.com → QQ 邮箱、
 *   weixin.qq.com → 微信、qq.com → QQ），无法识别时退到 link；
 * - 其余为手动指定，用于微信号、QQ 号这类没有标准 URL 的联系方式。
 */
export const SOCIAL_LINK_ICONS = [
  'auto',
  'github',
  'qqmail',
  'wechat',
  'qq',
  'mail',
  'phone',
  'link',
] as const;
export type SocialLinkIcon = (typeof SOCIAL_LINK_ICONS)[number];

const QQ_MAIL_DOMAINS = new Set(['qq.com', 'vip.qq.com']);
const WECHAT_DOMAINS = new Set(['weixin.qq.com', 'wechat.com', 'weixin.com']);

/**
 * 按地址自动识别图标类型（永远返回一个具体类型，不返回 auto）。
 *
 * 判定顺序有讲究：weixin.qq.com 是 qq.com 的子域，必须先判微信再判 QQ；
 * 邮箱只在 mailto: 下按域名区分 QQ 邮箱与普通邮箱。
 */
export function detectSocialLinkIcon(raw: string): SocialLinkIcon {
  const checked = checkSocialLinkUrl(raw);
  if (!checked.ok) return 'link';

  const { url, protocol } = checked;
  if (protocol === 'mailto:') {
    const domain = url.slice('mailto:'.length).split('@')[1]?.toLowerCase() ?? '';
    return QQ_MAIL_DOMAINS.has(domain) ? 'qqmail' : 'mail';
  }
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
  icon: z.enum(SOCIAL_LINK_ICONS).optional(),
});
export type SocialLinkDto = z.infer<typeof SocialLinkSchema>;

/**
 * 社交链接（写入用）：协议白名单 + 自动补全协议头 + 可选手动图标。
 *
 * transform 会把归一化后的 url 写进数据库，保证库里存的是可直接渲染的地址。
 */
export const SocialLinkInputSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((value) => checkSocialLinkUrl(value).ok, { message: '链接格式不支持' })
    .transform((value) => {
      const checked = checkSocialLinkUrl(value);
      return checked.ok ? checked.url : value;
    }),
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
});
export type SiteSettingsDto = z.infer<typeof SiteSettingsDtoSchema>;

/** 更新站点设置：字段全部可选 */
export const UpdateSiteSettingsInputSchema = z.object({
  siteTitle: z.string().min(1).max(100).optional(),
  siteDescription: z.string().max(300).optional(),
  aboutMd: z.string().optional(),
  avatarImageId: z.string().nullable().optional(),
  socialLinks: z.array(SocialLinkInputSchema).max(20).optional(),
});
export type UpdateSiteSettingsInput = z.infer<typeof UpdateSiteSettingsInputSchema>;

/** sitemap 条目，只包含公开文章与公开页面 */
export const SitemapEntrySchema = z.object({
  url: z.string().min(1),
  lastModified: DateTimeStringSchema,
});
export type SitemapEntry = z.infer<typeof SitemapEntrySchema>;
