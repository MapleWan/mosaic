import type { MetadataRoute } from "next";

import { attempt, getSitemap } from "@/lib/api/public";
import { absoluteUrl } from "@/lib/seo";

/**
 * sitemap 依赖 API，构建期不应阻塞：
 * 无 API 时只输出站点基础页面，运行时再补公开文章。
 */
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entries: MetadataRoute.Sitemap = [
    {
      url: absoluteUrl("/"),
      lastModified: now,
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: absoluteUrl("/about"),
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.5,
    },
  ];

  const result = await attempt(getSitemap());
  if (!result.ok) return entries;

  const seen = new Set(entries.map((entry) => entry.url));

  for (const item of result.data) {
    const url = absoluteUrl(item.url);
    if (seen.has(url)) continue;
    seen.add(url);

    const parsed = new Date(item.lastModified);
    entries.push({
      url,
      lastModified: Number.isNaN(parsed.getTime()) ? undefined : parsed,
      changeFrequency: "weekly",
      priority: 0.8,
    });
  }

  return entries;
}
