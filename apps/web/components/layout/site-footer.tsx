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
    <footer className="mt-auto border-t border-border/60">
      <div className="mx-auto flex w-full max-w-page flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-2">
          <p className="font-serif text-sm font-medium">
            © {year} {siteName} · 把零散的思考，拼成自己的风景。
          </p>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            {tagline?.trim() || "按空间收纳的笔记与长文，公开与私密共用同一套页面。"}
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
        </nav>
      </div>
    </footer>
  );
}
