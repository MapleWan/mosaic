import Link from "next/link";
import type { Viewer } from "@maple/shared";

type SiteFooterProps = {
  siteName?: string;
  tagline?: string;
  viewer: Viewer;
};

export function SiteFooter({ siteName = "Mosaic", tagline, viewer }: SiteFooterProps) {
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer mt-auto border-t border-border/60">
      <div className="mx-auto flex w-full max-w-page flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-2">
          <p className="font-serif text-sm font-medium">
            © {year} {siteName} · 记录你的工作，沉淀你的知识，让 AI 延续你的经验。
          </p>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            {tagline?.trim() || "按空间收纳的笔记与长文，公开与私密共用同一套页面。"}
          </p>
          {/* 字体说明：思源黑体（Noto Sans SC）采用 SIL Open Font License 1.1，
              允许自由商用与嵌入，但分发时必须附带许可证全文（/fonts/OFL.txt）。
              OFL 不强制页面署名，这里保留出处与协议链接以便追溯。 */}
          <p className="text-xs leading-relaxed text-muted-foreground">
            中文字体采用{" "}
            <a
              href="/fonts/OFL.txt"
              target="_blank"
              rel="noreferrer noopener"
              className="underline underline-offset-4 transition-colors hover:text-foreground"
            >
              思源黑体 Noto Sans SC
            </a>
            （SIL Open Font License 1.1）
          </p>
        </div>

        <nav aria-label="页脚导航" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <Link
            href="/"
            className="text-muted-foreground transition-colors hover:text-foreground"
          >
            首页
          </Link>
          <Link
            href="/about"
            className="text-muted-foreground transition-colors hover:text-foreground"
          >
            关于站点
          </Link>
          {viewer.authenticated && viewer.user && (
            <Link
              href={`/u/${viewer.user.username}`}
              className="text-muted-foreground transition-colors hover:text-foreground"
            >
              关于我
            </Link>
          )}
          <Link
            href="/search"
            className="text-muted-foreground transition-colors hover:text-foreground"
          >
            搜索
          </Link>
          {/* 屏保是独立的静态页（public/screensaver.html），用普通 a 标签新标签打开：
              平板上可以直接「添加到主屏幕」当独立应用常驻，不带站点页头页脚。 */}
          <a
            href="/screensaver.html"
            target="_blank"
            rel="noreferrer noopener"
            title="在新标签页打开 Mosaic 屏保"
            className="text-muted-foreground transition-colors hover:text-foreground"
          >
            屏保
          </a>
        </nav>
      </div>
    </footer>
  );
}
