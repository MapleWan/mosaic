import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { ExternalLinkIcon, GlobeIcon, Link2Icon, PencilIcon } from "lucide-react";

import { EmptyState } from "@/components/post/empty-state";
import { MarkdownRenderer } from "@/components/markdown/markdown-renderer";
import { imageUrl } from "@/components/post/post-card";
import { resolveSocialIcon, SocialLinkGlyph } from "@/components/social/social-icons";
import { Button } from "@/components/ui/button";
import { attempt, getAbout, getSiteSettingsSafe, getViewerSafe } from "@/lib/api/public";
import { pageMetadata } from "@/lib/seo";
import { cn } from "@/lib/utils";
import { checkSocialLinkUrl } from "@maple/shared";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettingsSafe();
  const description = settings.siteDescription?.trim() || "关于站点与作者。";

  return pageMetadata({
    title: "关于",
    description,
    path: "/about",
    siteName: settings.siteTitle?.trim() || "Mosaic",
  });
}

export default async function AboutPage() {
  const [settings, viewer, aboutResult] = await Promise.all([
    getSiteSettingsSafe(),
    getViewerSafe(),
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
            About
          </p>
          <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
            {siteName}
          </h1>
          <p className="mt-2 max-w-2xl text-[0.98rem] leading-relaxed text-muted-foreground text-pretty">
            {tagline}
          </p>

          {viewer.canEdit && (
            <div className="mt-4">
              <Button asChild variant="outline" size="sm" className="rounded-full">
                <Link href="/settings">
                  <PencilIcon className="size-4" aria-hidden />
                  编辑资料
                </Link>
              </Button>
            </div>
          )}
        </div>
      </header>

      {!aboutResult.ok && (
        <p className="mt-6 rounded-[var(--radius-lg)] border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
          关于接口暂时不可用，以下内容来自站点设置，可能不是最新。
        </p>
      )}

      <section aria-label="关于正文" className="motion-reveal mt-10" style={{ "--motion-delay": "140ms" } as CSSProperties}>
        {about.aboutMd?.trim() ? (
          <MarkdownRenderer content={about.aboutMd} />
        ) : (
          <EmptyState
            icon={<GlobeIcon className="size-5" />}
            title="还没有填写关于内容"
            description={
              viewer.canEdit
                ? "在站点设置里写一段自我介绍与建站说明，会显示在这里。"
                : "站长还没有写自我介绍，先去看看文章吧。"
            }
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
              const chipClass =
                "inline-flex max-w-full items-center gap-2 rounded-full border border-border/70 bg-card/50 px-4 py-2 text-sm text-muted-foreground transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)]";

              // 历史数据里可能存在不受支持的链接：不渲染成可点击的 a，避免 href 注入
              if (!checked.ok) {
                return (
                  <li key={`${link.url}-${index}`}>
                    <span className={cn(chipClass, "opacity-60")} title={link.url}>
                      <Link2Icon className="size-4 shrink-0" aria-hidden />
                      <span className="break-all">{link.url}</span>
                    </span>
                  </li>
                );
              }

              const icon = resolveSocialIcon(link.icon, checked.url);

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
                    <span className="break-all">{checked.url}</span>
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
