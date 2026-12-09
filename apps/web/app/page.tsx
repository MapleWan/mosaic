import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { PendingDim } from "@/components/layout/nav-progress";
import { PageError } from "@/components/layout/page-error";
import { PostList } from "@/components/post/post-list";
import { PostPagination } from "@/components/post/post-pagination";
import {
  attempt,
  getFeed,
  getProfileSafe,
  getSiteSettingsSafe,
  getSpacesSafe,
} from "@/lib/api/public";
import { formatNumber } from "@/lib/format";
import { FALLBACK_SITE_NAME, pageMetadata } from "@/lib/seo";
import { isSiteHomeView, SITE_HOME_HREF } from "@/lib/site-home";

const PAGE_SIZE = 12;

type HomePageProps = {
  searchParams: Promise<{ page?: string | string[]; view?: string | string[] }>;
};

function readPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettingsSafe();
  const siteName = settings.siteTitle?.trim() || FALLBACK_SITE_NAME;

  return {
    ...pageMetadata({
      title: siteName,
      description: settings.siteDescription || "社区里所有人公开的文章，按发布时间倒序。",
      path: "/",
      siteName,
    }),
    title: { absolute: `${siteName} · 写作社区` },
  };
}

/** 首页：所有人的公开文章聚合 feed（匿名与登录口径一致） */
export default async function HomePage({ searchParams }: HomePageProps) {
  const { page: pageParam, view: viewParam } = await searchParams;
  const page = readPage(pageParam);
  // 显式带 ?view=site 的入口（顶栏「站点主页」等）不按偏好重定向：
  // 否则把首页设成默认空间 / 每日记录后，社区 feed 就再也进不去了。
  const forceSiteHome = isSiteHomeView(viewParam);

  // 首页默认页面（个人资料里的偏好）：登录用户可能直接进入默认空间或每日记录；
  // 匿名访问、偏好未设置或资料接口不可用时，都留在社区 feed。
  if (!forceSiteHome) {
    const profile = await getProfileSafe();
    if (profile?.homeView === "journal") {
      redirect("/journal");
    }
    if (profile?.homeView === "space") {
      const target =
        profile.defaultSpace ?? (await getSpacesSafe()).find((space) => space.canManage);
      if (target) {
        redirect(`/${target.slug}`);
      }
    }
  }

  const feedResult = await attempt(getFeed({ page, pageSize: PAGE_SIZE }));

  if (!feedResult.ok) {
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError
          error={feedResult.error}
          title="首页暂时打不开"
          retryHref={forceSiteHome ? SITE_HOME_HREF : "/"}
          description={
            feedResult.error.code === "NETWORK_ERROR"
              ? "首页需要聚合数据才能渲染。请确认 API 已启动，然后刷新重试。"
              : "后端返回了错误，稍后刷新再试。"
          }
        />
      </div>
    );
  }

  const { items: posts, total, totalPages } = feedResult.data;

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (target > 1) query.set("page", String(target));
    // 翻页必须延续 ?view=site，否则第 2 页起又会被偏好重定向打回空间
    if (forceSiteHome) query.set("view", "site");
    const qs = query.toString();
    return `/${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="mx-auto w-full max-w-page px-4 pb-10 pt-6 sm:px-6 sm:pb-14 sm:pt-8">
      <header className="motion-reveal border-b border-border/60 pb-8">
        <h1 className="font-serif text-[1.8rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.15rem]">
          最新动态
        </h1>
        <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
          社区里所有用户公开的文章，按发布时间倒序排列。
        </p>
      </header>

      <section aria-labelledby="feed-posts" className="motion-reveal mt-10 min-w-0" style={{ "--motion-delay": "120ms" } as CSSProperties}>
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 id="feed-posts" className="font-serif text-lg font-medium tracking-tight">
            公开文章
          </h2>
          <p className="text-xs text-muted-foreground tabular-nums">共 {formatNumber(total)} 篇</p>
        </div>

        <PendingDim>
          <PostList
            posts={posts}
            showSpace
            hrefSuffix="?from=home"
            columns={3}
            infinite={{ path: "/feed", pageSize: PAGE_SIZE, page, totalPages }}
            emptyTitle="还没有公开内容"
            emptyDescription="大家还没有发布公开文章。登录后可以从自己的空间开始写第一篇。"
            emptyAction={
              <Link
                href="/settings/spaces"
                className="rounded-full underline decoration-primary/40 underline-offset-4 text-sm text-foreground hover:text-primary"
              >
                创建我的空间
              </Link>
            }
          />
        </PendingDim>

        <PostPagination page={page} totalPages={totalPages} buildHref={buildHref} className="mt-8" />
      </section>
    </div>
  );
}
