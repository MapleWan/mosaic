/**
 * 页面级 SEO 元信息工具。
 *
 * 根 layout 用 generateMetadata 按站点设置生成 title 模板与默认 OG，
 * 各页面只需给出自己的标题 / 描述 / 路径，canonical 与 OG url 统一在这里拼。
 */
import type { Metadata } from "next";

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(
  /\/$/,
  "",
);

export const FALLBACK_SITE_NAME = "Mosaic";

export function absoluteUrl(path = "/"): string {
  return new URL(path.startsWith("/") ? path : `/${path}`, SITE_URL).toString();
}

/** 摘要截断：OG 描述控制在 160 字以内 */
export function truncate(text: string, max = 160): string {
  const value = text.replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

export type PageMetaInput = {
  title: string;
  description?: string;
  /** 站点内路径，如 `/notes/posts/hello` */
  path: string;
  siteName?: string;
  type?: "website" | "article";
  publishedTime?: string | null;
  modifiedTime?: string | null;
  noindex?: boolean;
};

export function pageMetadata({
  title,
  description,
  path,
  siteName = FALLBACK_SITE_NAME,
  type = "website",
  publishedTime,
  modifiedTime,
  noindex = false,
}: PageMetaInput): Metadata {
  const url = absoluteUrl(path);
  const fullTitle = title === siteName ? siteName : `${title} · ${siteName}`;
  const desc = description ? truncate(description) : undefined;

  return {
    title,
    description: desc,
    alternates: { canonical: url },
    openGraph: {
      type,
      locale: "zh_CN",
      siteName,
      title: fullTitle,
      description: desc,
      url,
      ...(type === "article"
        ? {
            publishedTime: publishedTime ?? undefined,
            modifiedTime: modifiedTime ?? undefined,
          }
        : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description: desc,
    },
    ...(noindex ? { robots: { index: false, follow: false } } : {}),
  };
}
