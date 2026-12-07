import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { ExternalLinkIcon, GlobeIcon } from "lucide-react";

import { EmptyState } from "@/components/post/empty-state";
import { MarkdownRenderer } from "@/components/markdown/markdown-renderer";
import { imageUrl } from "@/components/post/post-card";
import { resolveSocialIcon, SocialLinkGlyph } from "@/components/social/social-icons";
import { Button } from "@/components/ui/button";
import { attempt, getAbout, getSiteSettingsSafe } from "@/lib/api/public";
import { pageMetadata } from "@/lib/seo";
import { cn } from "@/lib/utils";
import { checkSocialLinkUrl } from "@maple/shared";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettingsSafe();
  const description = settings.siteDescription?.trim() || "关于站点与作者。";

  return pageMetadata({
    title: "关于站点",
    description,
    path: "/about",
    siteName: settings.siteTitle?.trim() || "Mosaic",
  });
}

export default async function AboutPage() {
  const [settings, aboutResult] = await Promise.all([
    getSiteSettingsSafe(),
    attempt(getAbout()),
  ]);

  // /about 失败时退回站点设置（两者字段同源），网络错误不白屏
  const about = aboutResult.ok
    ? aboutResult.data
    : {
        aboutMd: settings.aboutMd ?? "",
        avatarImageId: settings.avatarImageId ?? null,
        socialLinks: settings.socialLinks ?? [],
      };

  const siteName = settings.siteTitle?.trim() || "Mosaic";
  const tagline = settings.siteDescription?.trim() || "写点东西，留给自己，也留给路过的人。";
  const socialLinks = about.socialLinks ?? [];

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
      <header className="glass-panel motion-reveal flex flex-col gap-6 p-6 sm:flex-row sm:items-start sm:p-8" style={{ "--motion-delay": "50ms" } as CSSProperties}>
        {about.avatarImageId ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(about.avatarImageId)}
            alt={`${siteName} 的头像`}
            width={96}
            height={96}
            className="size-24 shrink-0 rounded-full border border-border/70 object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="grid size-24 shrink-0 place-items-center rounded-full border border-border/70 bg-accent font-serif text-3xl font-semibold text-accent-foreground"
          >
            {siteName.slice(0, 1)}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
            <GlobeIcon className="size-3.5" aria-hidden />
            About Site
          </p>
          <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
            {siteName}
          </h1>
          <p className="mt-2 max-w-2xl text-[0.98rem] leading-relaxed text-muted-foreground text-pretty">
            {tagline}
          </p>
        </div>
      </header>

      {!aboutResult.ok && (
        <p className="mt-6 rounded-[var(--radius-lg)] border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
          关于站点接口暂时不可用，以下内容来自站点设置，可能不是最新。
        </p>
      )}

      <section aria-label="关于站点正文" className="motion-reveal mt-10" style={{ "--motion-delay": "140ms" } as CSSProperties}>
        {about.aboutMd?.trim() ? (
          <MarkdownRenderer content={about.aboutMd} />
        ) : (
          <EmptyState
            icon={<GlobeIcon className="size-5" />}
            title="还没有填写站点介绍"
            description="站点介绍由管理员在后台维护；想介绍自己，请去个人主页编辑「关于我」。"
            action={
              <Button asChild variant="outline" className="rounded-full">
                <Link href="/">回到首页</Link>
              </Button>
            }
          />
        )}
      </section>

      {socialLinks.length > 0 && (
        <section aria-labelledby="social-heading" className="mt-12 border-t border-border/60 pt-8">
          <h2
            id="social-heading"
            className="font-serif text-lg font-medium tracking-tight"
          >
            在别处找到我
          </h2>
          <ul className="mt-4 flex flex-wrap gap-2">
            {socialLinks.map((link, index) => {
              const checked = checkSocialLinkUrl(link.url);
              const icon = resolveSocialIcon(link.icon, link.url);
              const chipClass =
                "inline-flex max-w-full items-center gap-2 rounded-full border border-border/70 bg-card/50 px-4 py-2 text-sm text-muted-foreground transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)]";

              // 非 URL 的联系方式（QQ 号 / 微信号等）：原样显示用户填写的内容，不做成链接，
              // 避免 href 注入与无效跳转
              if (!checked.ok) {
                return (
                  <li key={`${link.url}-${index}`}>
                    <span className={chipClass} title={link.url}>
                      <SocialLinkGlyph kind={icon} className="shrink-0" />
                      <span className="break-all">{link.url}</span>
                    </span>
                  </li>
                );
              }

              return (
                <li key={`${link.url}-${index}`}>
                  <a
                    href={checked.url}
                    // 只有 http(s) 外链才新窗口打开；mailto/tel 交给系统应用
                    {...(checked.external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
                    title={checked.url}
                    className={cn(
                      chipClass,
                      "hover:-translate-y-0.5 hover:border-primary/40 hover:text-foreground hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
                    )}
                  >
                    <SocialLinkGlyph kind={icon} className="shrink-0" />
                    <span className="break-all">{link.url}</span>
                    {checked.external && <ExternalLinkIcon className="size-3.5 shrink-0 opacity-60" aria-hidden />}
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
