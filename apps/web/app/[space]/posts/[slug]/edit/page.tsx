import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EditorHost } from "@/components/editor/editor-host";
import type { EditorPostSnapshot } from "@/components/editor/types";
import { PageError } from "@/components/layout/page-error";
import { requireEditAccess } from "@/lib/api/admin";
import { attempt, getMySpacesSafe, getPost, getSeries, getSpace, getTags } from "@/lib/api/public";

type EditPostPageProps = {
  params: Promise<{ space: string; slug: string }>;
};

export const metadata: Metadata = {
  title: "编辑文章",
  robots: { index: false, follow: false },
};

/**
 * 编辑文章页（RSC）。
 *
 * 只在这里做一次「登录 → 空间 → 文章 → 标签 / 系列」的并行取数，
 * 之后的保存编排全部在 EditorHost（client）里完成。
 * 详情 DTO 里的 series 只有 slug（PATCH 需要 id），所以用系列列表做一次映射。
 */
export default async function EditPostPage({ params }: EditPostPageProps) {
  const { space: spaceSlug, slug } = await params;

  const viewer = await requireEditAccess(`/${spaceSlug}/posts/${slug}/edit`);
  if (!viewer.ok) {
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError
          error={viewer.error}
          title="编辑页暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref={`/${spaceSlug}/posts/${slug}/edit`}
        />
      </div>
    );
  }

  const [spaceResult, postResult, tagsResult, seriesResult, mySpaces] = await Promise.all([
    attempt(getSpace(spaceSlug)),
    attempt(getPost(spaceSlug, slug)),
    attempt(getTags(spaceSlug)),
    attempt(getSeries(spaceSlug)),
    getMySpacesSafe(),
  ]);

  if (!spaceResult.ok) {
    if (spaceResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError
          error={spaceResult.error}
          title="空间打不开"
          retryHref={`/${spaceSlug}/posts/${slug}/edit`}
        />
      </div>
    );
  }

  // 匿名 / 无权限时 API 一律 404：这里同样当作不存在
  if (!postResult.ok) {
    if (postResult.error.isNotFound) notFound();
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError
          error={postResult.error}
          title="文章打不开"
          retryHref={`/${spaceSlug}/posts/${slug}/edit`}
        />
      </div>
    );
  }

  if (!seriesResult.ok) {
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError
          error={seriesResult.error}
          title="系列列表取不到"
          retryHref={`/${spaceSlug}/posts/${slug}/edit`}
        />
      </div>
    );
  }

  const space = spaceResult.data;
  const post = postResult.data;
  const series = seriesResult.data;

  // 只能编辑自己空间的文章：他人公开文章虽可读，但无权进编辑器，按不存在处理
  if (post.canManage !== true) notFound();

  const seriesId = post.series
    ? (series.find((item) => item.slug === post.series?.slug)?.id ?? null)
    : null;

  const snapshot: EditorPostSnapshot = {
    id: post.id,
    slug: post.slug,
    status: post.status,
    visibility: post.visibility,
    title: post.title,
    summary: post.summary,
    contentMd: post.contentMd,
    tagNames: post.tags,
    seriesId,
    seriesOrder: post.series?.order ?? null,
    coverImageId: post.coverImage?.id ?? null,
    publishedAt: post.publishedAt ?? null,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  };

  return (
    <EditorHost
      mode="edit"
      space={{
        id: space.id,
        slug: space.slug,
        name: space.name,
        visibility: space.visibility,
      }}
      // 可切换的保存空间：自己的全部空间（含私密），切换即把文章迁移过去
      spaces={mySpaces}
      tags={tagsResult.ok ? tagsResult.data.items : []}
      series={series}
      post={snapshot}
    />
  );
}
