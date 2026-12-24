import type { CSSProperties, ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeftIcon,
  BoxesIcon,
  ClockIcon,
  HourglassIcon,
  KeyRoundIcon,
  Share2Icon,
  UnlinkIcon,
} from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { MarkdownRenderer } from "@/components/markdown/markdown-renderer";
import { FloatingToc } from "@/components/post/toc";
import { UnlockForm } from "@/components/share/unlock-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { attempt, getShareMeta, getSharedPost } from "@/lib/api/public";
import { formatDate, formatReadingTime } from "@/lib/format";
import { extractToc, readingTime } from "@/lib/toc";

/**
 * 分享页始终 noindex：标题只在解锁后由正文区渲染，
 * 静态 metadata 不读取文章标题，避免未解锁时泄露。
 */
export const metadata: Metadata = {
  title: "分享的文章",
  robots: { index: false, follow: false },
};

type SharePageProps = {
  params: Promise<{ token: string }>;
};

function ShareNotice({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-16 sm:py-24">
      <div className="glass-panel p-8 text-center">
        <span
          aria-hidden
          className="mx-auto grid size-12 place-items-center rounded-full bg-accent text-accent-foreground"
        >
          {icon}
        </span>
        <h1 className="mt-4 font-serif text-xl font-semibold tracking-tight text-balance">
          {title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground text-pretty">{description}</p>
        <Button asChild variant="outline" className="mt-6 rounded-full">
          <Link href="/">
            <ArrowLeftIcon className="size-4" aria-hidden />
            回到首页
          </Link>
        </Button>
      </div>
    </div>
  );
}

export default async function SharePage({ params }: SharePageProps) {
  const { token } = await params;
  const metaResult = await attempt(getShareMeta(token));

  if (!metaResult.ok) {
    if (metaResult.error.status === 410) {
      return (
        <ShareNotice
          icon={<HourglassIcon className="size-5" />}
          title="链接已过期"
          description="这个分享链接已超过有效期。如果仍需要阅读，请联系作者重新生成。"
        />
      );
    }
    if (metaResult.error.isNotFound) {
      return (
        <ShareNotice
          icon={<UnlinkIcon className="size-5" />}
          title="链接无效或已撤销"
          description="链接可能已被撤销，或从来没有存在过。请向作者确认分享地址。"
        />
      );
    }
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6">
        <PageError error={metaResult.error} title="分享页打不开" retryHref={`/s/${token}`} />
      </div>
    );
  }

  const meta = metaResult.data;

  if (meta.expired) {
    return (
      <ShareNotice
        icon={<HourglassIcon className="size-5" />}
        title="链接已过期"
        description="这个分享链接已超过有效期。如果仍需要阅读，请联系作者重新生成。"
      />
    );
  }

  if (meta.revoked) {
    return (
      <ShareNotice
        icon={<UnlinkIcon className="size-5" />}
        title="链接无效或已撤销"
        description="链接可能已被撤销，或从来没有存在过。请向作者确认分享地址。"
      />
    );
  }

  // 未解锁：不渲染标题、标签与正文，只给密码入口
  if (meta.requiresPassword && !meta.unlocked) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16 sm:py-20">
        <div className="glass-panel p-6 sm:p-8">
          <span
            aria-hidden
            className="grid size-11 place-items-center rounded-full bg-accent text-accent-foreground"
          >
            <KeyRoundIcon className="size-5" />
          </span>
          <p className="mt-4 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
            Shared link
          </p>
          <h1 className="mt-1 font-serif text-xl font-semibold tracking-tight">
            这篇内容需要密码
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            输入分享密码即可阅读。未解锁前不会展示标题与正文。
          </p>
          <div className="mt-6">
            <UnlockForm token={token} />
          </div>
        </div>
      </div>
    );
  }

  const postResult = await attempt(getSharedPost(token));

  if (!postResult.ok) {
    if (postResult.error.status === 410) {
      return (
        <ShareNotice
          icon={<HourglassIcon className="size-5" />}
          title="链接已过期"
          description="这个分享链接已超过有效期。如果仍需要阅读，请联系作者重新生成。"
        />
      );
    }
    if (postResult.error.isNotFound) {
      return (
        <ShareNotice
          icon={<UnlinkIcon className="size-5" />}
          title="链接无效或已撤销"
          description="链接可能已被撤销，或从来没有存在过。请向作者确认分享地址。"
        />
      );
    }
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6">
        <PageError error={postResult.error} title="分享内容取不到" retryHref={`/s/${token}`} />
      </div>
    );
  }

  const post = postResult.data;
  const minutes = readingTime(post.contentMd);
  const toc = extractToc(post.contentMd);
  const hasToc = toc.length > 0;

  return (
    <div className="mx-auto w-full max-w-page px-4 pb-8 pt-4 sm:px-6 sm:pb-10 sm:pt-5">
      <article
        className="post-reading-column"
        /* xl 起正文按阅读列居中；有目录时两侧为悬浮目录让位（样式见 globals.css） */
        data-has-toc={hasToc ? "" : undefined}
      >
        {/* 分享标识条：玻璃配方与文章详情页工具条一致，随正文滚动悬浮 */}
        <div className="sticky top-16 z-30 -mx-4 border-b border-border/60 bg-background/70 px-4 py-2 backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-background/60 sm:-mx-6 sm:px-6 xl:mx-0 xl:px-0">
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground/85">
              <Share2Icon className="size-3.5" aria-hidden />
              分享阅读
            </span>
            <span className="inline-flex max-w-48 items-center gap-1 rounded-full bg-muted/80 px-2 py-0.5 font-medium text-foreground/85">
              <BoxesIcon className="size-3 shrink-0 opacity-70" aria-hidden />
              <span className="truncate">{post.spaceName}</span>
            </span>
          </div>
        </div>

        <header className="motion-reveal" style={{ "--motion-delay": "60ms" } as CSSProperties}>
          <h1 className="mt-3 max-w-3xl font-serif text-[2rem] leading-[1.18] font-semibold tracking-tight text-balance sm:mt-6 sm:text-[2.5rem]">
            {post.title}
          </h1>

          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            {post.publishedAt && (
              <>
                <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
                <span aria-hidden>·</span>
              </>
            )}
            <span className="inline-flex items-center gap-1">
              <ClockIcon className="size-3.5" aria-hidden />
              {formatReadingTime(minutes)}
            </span>
          </div>

          {post.tags.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              {post.tags.map((tag) => (
                <Badge key={tag} variant="secondary" className="font-normal">
                  #{tag}
                </Badge>
              ))}
            </div>
          )}
        </header>

        <div className="mt-8 min-w-0">
          <MarkdownRenderer content={post.contentMd} className="prose-wide" />

          <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5">
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              此页通过分享链接访问，不需要登录，并已禁止搜索引擎收录。
            </p>
            <Button asChild variant="outline" size="sm" className="rounded-full">
              <Link href="/">
                <ArrowLeftIcon className="size-4" aria-hidden />
                回到首页
              </Link>
            </Button>
          </footer>
        </div>
      </article>

      {hasToc && <FloatingToc items={toc} />}
    </div>
  );
}
