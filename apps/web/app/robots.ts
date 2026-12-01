import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/seo";

/** 分享入口、管理端与 API 不应被抓取；其余公开页面放开 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/s/", "/settings", "/images", "/api/"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
