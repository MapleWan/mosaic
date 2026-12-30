import { SpaceIcon } from "@/components/space-icon";
import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BoxesIcon, ExternalLinkIcon, NewspaperIcon } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { PendingDim } from "@/components/layout/nav-progress";
import { MarkdownRenderer } from "@/components/markdown/markdown-renderer";
import { PostList } from "@/components/post/post-list";
import { PostPagination } from "@/components/post/post-pagination";
import { imageUrl } from "@/components/post/post-card";
import { resolveSocialIcon, SocialLinkGlyph } from "@/components/social/social-icons";
import { Badge } from "@/components/ui/badge";
import {
  attempt,
  getFeed,
  getPublicProfile,
  getSiteSettingsSafe,
  getViewerSafe,
} from "@/lib/api/public";
import { formatNumber } from "@/lib/format";
import { pageMetadata } from "@/lib/seo";
import { SITE_HOME_HREF } from "@/lib/site-home";
import { cn } from "@/lib/utils";
import { checkSocialLinkUrl } from "@maple/shared";

const PAGE_SIZE = 12;

type ProfilePageProps = {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

function readPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export async function generateMetadata({ params }: ProfilePageProps): Promise<Metadata> {
  const { username } = await params;
  const [result, settings] = await Promise.all([
    attempt(getPublicProfile(username)),
    getSiteSettingsSafe(),
  ]);

  if (!result.ok) {
    return { title: "用户不存在", robots: { index: false, follow: false } };
  }

  const profile = result.data;
  return pageMetadata({
    title: profile.displayName?.trim() || profile.username,
    description: profile.bio?.trim() || `${profile.username} 的公开空间与文章。`,
    path: `/u/${profile.username}`,
    siteName: settings.siteTitle?.trim() || "Mosaic",
  });
}

/** 公开个人主页：头像 / 简介 / 社交链接 + 公开空间 + 其公开文章 feed */
export default async function ProfilePage({ params, searchParams }: ProfilePageProps) {
  const { username } = await params;
  const { page: pageParam } = await searchParams;
  const page = readPage(pageParam);

  const [profileResult, feedResult, viewer] = await Promise.all([
    attempt(getPublicProfile(username)),
    attempt(getFeed({ author: username, page, pageSize: PAGE_SIZE })),
    getViewerSafe(),
  ]);

  if (!profileResult.ok) {
    if (profileResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError
          error={profileResult.error}
          title="个人主页暂时打不开"
          retryHref={`/u/${username}`}
        />
      </div>
    );
  }

  const profile = profileResult.data;
  const displayName = profile.displayName?.trim() || profile.username;
  const posts = feedResult.ok ? feedResult.data.items : [];
  const total = feedResult.ok ? feedResult.data.total : 0;
  const totalPages = feedResult.ok ? feedResult.data.totalPages : 1;
  const socialLinks = profile.socialLinks ?? [];
  // 自己访问时才出现的身份区隔横幅：把「个人主页（访客视角）」与「站点主页 / 我的空间」说清楚
  const isSelf = viewer.authenticated && viewer.user?.username === profile.username;

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (target > 1) query.set("page", String(target));
    const qs = query.toString();
    return `/u/${username}${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="mx-auto w-full max-w-page px-4 py-10 sm:px-6 sm:py-14">
      <header
        className="glass-panel motion-reveal flex flex-col gap-6 p-6 sm:flex-row sm:items-start sm:p-8"
        style={{ "--motion-delay": "40ms" } as CSSProperties}
      >
        {profile.avatarImageId ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(profile.avatarImageId)}
            alt={`${displayName} 的头像`}
            width={96}
            height={96}
            className="size-24 shrink-0 rounded-full border border-border/70 object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="grid size-24 shrink-0 place-items-center rounded-full border border-border/70 bg-accent font-serif text-3xl font-semibold text-accent-foreground"
          >
            {displayName.slice(0, 1)}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <p className="font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
            @{profile.username}
          </p>
          <h1 className="mt-2 font-serif text-[1.9rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.2rem]">
            {displayName}
          </h1>
          {profile.bio?.trim() && (
            <p className="mt-2 max-w-2xl text-[0.98rem] leading-relaxed text-muted-foreground text-pretty">
              {profile.bio}
            </p>
          )}

          {socialLinks.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-2">
              {socialLinks.map((link, index) => {
                const checked = checkSocialLinkUrl(link.url);
                const icon = resolveSocialIcon(link.icon, link.url);
                const chipClass =
                  "inline-flex max-w-full items-center gap-2 rounded-full border border-border/70 bg-card/50 px-3 py-1.5 text-xs text-muted-foreground transition-colors";
                // 非 URL 的联系方式（QQ 号 / 微信号等）：原样显示用户填写的内容，不做成链接
                if (!checked.ok) {
                  return (
                    <li key={`${link.url}-${index}`}>
                      <span className={chipClass} title={link.url}>
                        <SocialLinkGlyph kind={icon} className="size-3.5 shrink-0" />
                        <span className="break-all">{link.url}</span>
                      </span>
                    </li>
                  );
                }
                return (
                  <li key={`${link.url}-${index}`}>
                    <a
                      href={checked.url}
                      {...(checked.external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
                      title={checked.url}
                      className={cn(
                        chipClass,
                        "hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      )}
                    >
                      <SocialLinkGlyph kind={icon} className="size-3.5 shrink-0" />
                      {/* 与关于页一致：图标 + 用户填写的原始内容 */}
                      <span className="break-all">{link.url}</span>
                      {checked.external && (
                        <ExternalLinkIcon className="size-3 shrink-0 opacity-60" aria-hidden />
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </header>

      {isSelf && (
        <div
          className="glass-panel motion-reveal mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-primary/25 px-4 py-3 text-sm sm:mt-6"
          style={{ "--motion-delay": "80ms" } as CSSProperties}
        >
          <p className="text-muted-foreground">
            这是你的<span className="font-medium text-foreground">个人主页</span>
            ——访客看到的就是这一页；私密空间与草稿请从顶栏「我的空间」管理，社区动态在「站点主页」。
          </p>
          <Link
            href="/settings"
            className="shrink-0 rounded-full border border-primary/30 px-3 py-1 text-xs transition-colors hover:border-primary/60 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            编辑资料
          </Link>
        </div>
      )}

      {profile.spaces.length > 0 && (
        <section
          aria-labelledby="profile-spaces"
          className="motion-reveal mt-10"
          style={{ "--motion-delay": "120ms" } as CSSProperties}
        >
          <h2 id="profile-spaces" className="mb-4 flex items-center gap-2 font-serif text-lg font-medium tracking-tight">
            <BoxesIcon className="size-4 text-muted-foreground" aria-hidden />
            公开空间
          </h2>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {profile.spaces.map((space) => (
              <li key={space.id}>
                <Link
                  href={`/${space.slug}`}
                  className="flex h-full min-w-0 flex-col gap-1 rounded-[var(--radius-lg)] border border-border/70 bg-card/50 p-4 transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="flex items-center justify-between gap-2">
                    <SpaceIcon icon={space.icon} />
                    <span className="flex-1 truncate font-medium">{space.name}</span>
                    {space.visibility === "private" && (
                      <Badge variant="outline" className="shrink-0 text-[0.6rem]">
                        私密
                      </Badge>
                    )}
                  </span>
                  {space.description?.trim() && (
                    <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {space.description}
                    </span>
                  )}
                  <span className="mt-1 font-mono text-[0.7rem] text-muted-foreground tabular-nums">
                    {formatNumber(space.postCount ?? 0)} 篇公开文章
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section
        aria-labelledby="profile-posts"
        className="motion-reveal mt-10 min-w-0"
        style={{ "--motion-delay": "180ms" } as CSSProperties}
      >
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 id="profile-posts" className="flex items-center gap-2 font-serif text-lg font-medium tracking-tight">
            <NewspaperIcon className="size-4 text-muted-foreground" aria-hidden />
            公开文章
          </h2>
          <p className="text-xs text-muted-foreground tabular-nums">共 {formatNumber(total)} 篇</p>
        </div>

        {!feedResult.ok ? (
          <PageError error={feedResult.error} title="文章列表取不到" retryHref={`/u/${username}`} />
        ) : (
          <>
            <PendingDim>
              <PostList
                posts={posts}
                showSpace
                infinite={{
                  path: "/feed",
                  query: { author: username },
                  pageSize: PAGE_SIZE,
                  page,
                  totalPages,
                }}
                emptyTitle="还没有公开文章"
                emptyDescription={
                  <Link href={SITE_HOME_HREF} className="underline decoration-primary/40 underline-offset-4">
                    去看看社区里的其他文章
                  </Link>
                }
              />
            </PendingDim>
            <PostPagination page={page} totalPages={totalPages} buildHref={buildHref} className="mt-8" />
          </>
        )}
      </section>

      {/* 关于我：User.aboutMd 的公开展示位（与站点主页的「关于站点」分离） */}
      {profile.aboutMd?.trim() && (
        <section
          aria-labelledby="profile-about"
          className="motion-reveal mt-12 border-t border-border/60 pt-8"
          style={{ "--motion-delay": "220ms" } as CSSProperties}
        >
          <h2 id="profile-about" className="mb-4 font-serif text-lg font-medium tracking-tight">
            关于我
          </h2>
          <MarkdownRenderer content={profile.aboutMd} className="prose-full" />
        </section>
      )}
    </div>
  );
}
