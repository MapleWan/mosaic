import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon, GlobeIcon, InfoIcon, LockIcon, Share2Icon } from "lucide-react";

import { PageError } from "@/components/layout/page-error";
import { ShareManager } from "@/components/share/share-manager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/api/admin";
import { attempt, getPost } from "@/lib/api/public";

type SharePageProps = {
  params: Promise<{ space: string; slug: string }>;
};

export async function generateMetadata({ params }: SharePageProps): Promise<Metadata> {
  const { space, slug } = await params;
  return {
    title: `分享管理 · ${space}/${slug}`,
    robots: { index: false, follow: false },
  };
}

export default async function PostSharePage({ params }: SharePageProps) {
  const { space: spaceSlug, slug } = await params;
  const postHref = `/${spaceSlug}/posts/${slug}`;

  const access = await requireAdmin(`${postHref}/share`);
  if (!access.ok) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6">
        <PageError
          error={access.error}
          title="分享管理暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref={`${postHref}/share`}
        />
      </div>
    );
  }

  const postResult = await attempt(getPost(spaceSlug, slug));
  if (!postResult.ok) {
    if (postResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6">
        <PageError
          error={postResult.error}
          title="文章暂时打不开"
          description="无法读取文章信息，请确认后端服务后重试。"
          retryHref={postHref}
        />
      </div>
    );
  }

  const post = postResult.data;
  const isPrivate = post.visibility === "private";
  const isPublished = post.status === "published";
  const canShare = isPrivate && isPublished;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-12">
      <header className="mb-6">
        <Button asChild variant="ghost" size="sm" className="-ml-2 mb-3 rounded-full">
          <Link href={postHref}>
            <ArrowLeftIcon aria-hidden />
            返回文章
          </Link>
        </Button>

        <p className="flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
          <Share2Icon className="size-3.5" aria-hidden />
          Share
        </p>
        <h1 className="mt-2 font-serif text-[1.8rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.2rem]">
          分享管理
        </h1>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{post.spaceName}</span>
          <span aria-hidden className="text-muted-foreground/50">
            /
          </span>
          <span className="text-sm font-medium">{post.title}</span>
          <Badge variant={isPrivate ? "secondary" : "outline"} className="ml-1">
            {isPrivate ? (
              <>
                <LockIcon aria-hidden />
                私密
              </>
            ) : (
              <>
                <GlobeIcon aria-hidden />
                公开
              </>
            )}
          </Badge>
          <Badge variant="outline">{isPublished ? "已发布" : "草稿"}</Badge>
        </div>
      </header>

      {!canShare ? (
        <section className="glass-panel flex flex-col gap-4 p-6 sm:p-8">
          <span
            aria-hidden
            className="grid size-11 place-items-center rounded-full bg-accent text-accent-foreground"
          >
            <InfoIcon className="size-5" />
          </span>
          <div>
            <h2 className="font-serif text-lg font-medium tracking-tight">
              {!isPrivate ? "公开文章不需要分享链接" : "草稿需要先发布"}
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground text-pretty">
              {!isPrivate
                ? "这篇文章是公开可见的，任何人直接访问文章地址即可阅读，分享链接只在「已发布 + 私密」的文章上生效。"
                : "分享链接只对已发布的私密文章开放。先在编辑页把文章发布，再回来生成带密码的分享链接。"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm" className="rounded-full">
              <Link href={postHref}>
                <ArrowLeftIcon aria-hidden />
                返回文章
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm" className="rounded-full">
              <Link href={`/${spaceSlug}`}>浏览空间</Link>
            </Button>
          </div>
        </section>
      ) : (
        <ShareManager
          postId={post.id}
          postTitle={post.title}
          spaceSlug={spaceSlug}
          postSlug={slug}
        />
      )}
    </div>
  );
}
