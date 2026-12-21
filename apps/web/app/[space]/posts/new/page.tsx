import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EditorHost } from "@/components/editor/editor-host";
import { PageError } from "@/components/layout/page-error";
import { requireEditAccess } from "@/lib/api/admin";
import { attempt, getMySpacesSafe, getSeries, getSpace, getTags } from "@/lib/api/public";

type NewPostPageProps = {
  params: Promise<{ space: string }>;
};

export const metadata: Metadata = {
  title: "写文章",
  robots: { index: false, follow: false },
};

/**
 * 新建文章页（RSC）。
 *
 * - 登录校验在服务端完成（cookies → /api/auth/me），未登录回登录页并带回跳地址；
 * - 空间不可读 / 不属于自己 → 404；可见但不可管理不等于可以在这里写作；
 * - 标签只影响输入建议，取不到就降级为空；系列是元信息面板的必需数据，
 *   取不到宁可报错，也不静默当成「没有系列」（否则会把系列选择覆盖成空）。
 */
export default async function NewPostPage({ params }: NewPostPageProps) {
  const { space: spaceSlug } = await params;

  // 未登录才 redirect 登录页；API 不可达时渲染可重试错误块，不假装「未登录」
  const access = await requireEditAccess(`/${spaceSlug}/posts/new`);
  if (!access.ok) {
    return (
      <div className="mx-auto w-full max-w-page px-4 py-16 sm:px-6">
        <PageError
          error={access.error}
          title="写作页暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref={`/${spaceSlug}/posts/new`}
        />
      </div>
    );
  }

  const [spaceResult, tagsResult, seriesResult, mySpaces] = await Promise.all([
    attempt(getSpace(spaceSlug)),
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
          retryHref={`/${spaceSlug}/posts/new`}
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
          retryHref={`/${spaceSlug}/posts/new`}
        />
      </div>
    );
  }

  const space = spaceResult.data;
  // 只能在自己的空间里开新文章：他人空间即便公开也按不存在处理
  if (!space.canManage) notFound();

  return (
    <EditorHost
      mode="create"
      space={{
        id: space.id,
        slug: space.slug,
        name: space.name,
        visibility: space.visibility,
      }}
      // 可切换的保存空间：自己的全部空间（含私密）
      spaces={mySpaces}
      tags={tagsResult.ok ? tagsResult.data.items : []}
      series={seriesResult.data}
    />
  );
}
