import type { ReactNode } from "react";
import type { Metadata } from "next";

import { JournalAutoOpen } from "@/components/journal/journal-auto-open";
import { BackToTop } from "@/components/layout/back-to-top";
import { ArticleScrollReset } from "@/components/layout/article-scroll-reset";
import { NavProgressProvider, TopProgressBar } from "@/components/layout/nav-progress";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { MobileNavDock } from "@/components/layout/mobile-nav-dock";
import { SkipLink } from "@/components/layout/skip-link";
import { AgentLauncher } from "@/components/agents/agent-launcher";
import { NotesLauncher } from "@/components/notes/notes-launcher";
import { MustChangePasswordDialog } from "@/components/auth/must-change-password-dialog";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getSiteSettingsSafe, getSpacesSafe, getViewerSafe } from "@/lib/api/public";
import { FALLBACK_SITE_NAME, SITE_URL } from "@/lib/seo";
import { THEME_INIT_SCRIPT } from "@/lib/theme";

import "./globals.css";

const DEFAULT_DESCRIPTION =
  "按空间收纳的笔记与长文，支持私密写作、分享链接与全文搜索。";

/**
 * 全站按登录态渲染：viewer / spaces / 站点设置都随请求变化。
 * force-dynamic 让 build 阶段不预渲染任何页面（无 API 也能构建成功），
 * 同时保证 cookies() 读取到的登录态不会被静态缓存。
 */
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettingsSafe();
  const siteName = settings.siteTitle?.trim() || FALLBACK_SITE_NAME;
  const description = settings.siteDescription?.trim() || DEFAULT_DESCRIPTION;

  return {
    metadataBase: new URL(SITE_URL),
    title: {
      default: `${siteName} · 写作空间`,
      template: `%s · ${siteName}`,
    },
    description,
    applicationName: siteName,
    authors: [{ name: siteName }],
    keywords: ["写作空间", "笔记", "写作", "Markdown", siteName],
    openGraph: {
      type: "website",
      locale: "zh_CN",
      siteName,
      title: `${siteName} · 写作空间`,
      description,
      url: SITE_URL,
    },
    twitter: {
      card: "summary_large_image",
      title: `${siteName} · 写作空间`,
      description,
    },
    robots: { index: true, follow: true },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [viewer, spaces, settings] = await Promise.all([
    getViewerSafe(),
    getSpacesSafe(),
    getSiteSettingsSafe(),
  ]);

  const siteName = settings.siteTitle?.trim() || FALLBACK_SITE_NAME;
  const tagline = settings.siteDescription?.trim() || "";
  // 智能体只对登录用户开放，开关关掉时顶栏入口与右下角浮层同时消失（不留「点了才 404」的入口）
  const agentsEnabled = settings.agentsEnabled === true && viewer.authenticated;

  return (
    <html lang="zh-CN" data-theme="violet" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        {/* 首帧前同步主题，避免刷新闪烁；必须在 body 解析之前 */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-dvh flex-col bg-background text-foreground antialiased">
        <ThemeProvider>
          <NavProgressProvider>
            <TopProgressBar />
            <TooltipProvider delayDuration={150}>
              <SkipLink />
              <SiteHeader
                viewer={viewer}
                spaces={spaces}
                siteName={siteName}
                agentsEnabled={agentsEnabled}
              />
              <main id="main" className="flex-1">
                {viewer.user && !viewer.user.mustChangePassword && (
                  <JournalAutoOpen key={viewer.user.id} />
                )}
                {children}
              </main>
              <ArticleScrollReset />
              <BackToTop />
              <SiteFooter siteName={siteName} tagline={tagline} viewer={viewer} />
              {/* 左侧导航坞（窄屏专用）：把顶栏在 md 以下收起的一级入口放出来，
                  收起时只是一枚贴边手柄，点开滑出一列图标；md 以上不渲染 */}
              <MobileNavDock viewer={viewer} spaces={spaces} agentsEnabled={agentsEnabled} />
              {/* 底部居中悬浮坞：便笺与智能体共用一枚玻璃胶囊，点击或上滑打开各自面板；
                  两个子入口在各自的完整页面里会自行隐藏，都隐藏时坞整体不占位 */}
              {(agentsEnabled || viewer.authenticated) && (
                <div className="launcher-dock" role="toolbar" aria-label="快捷入口">
                  {viewer.authenticated && <NotesLauncher />}
                  {agentsEnabled && <AgentLauncher user={viewer.user} />}
                </div>
              )}
              {/* 管理员重置密码后：临时密码用户被不可关闭的弹窗强制改密 */}
              <MustChangePasswordDialog required={viewer.user?.mustChangePassword === true} />
            </TooltipProvider>
          </NavProgressProvider>
          <Toaster position="top-center" closeButton />
        </ThemeProvider>
      </body>
    </html>
  );
}
