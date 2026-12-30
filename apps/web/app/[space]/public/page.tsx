import { SpaceIcon } from "@/components/space-icon";
import { notFound } from "next/navigation";
import { PostList } from "@/components/post/post-list";
import { PostPagination } from "@/components/post/post-pagination";
import { attempt, getPosts } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { SpaceDto } from "@maple/shared";

export const metadata = { title: "公开预览", robots: { index: false } };

export default async function PublicSpace({
  params, searchParams,
}: {
  params: Promise<{ space: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { space } = await params;
  const n = Number((await searchParams).page);
  const page = Number.isSafeInteger(n) && n > 0 ? n : 1;
  // 分页也经服务器匿名请求，不能让带登录 Cookie 的浏览器追加作者私有内容。
  const [info, posts] = await Promise.all([
    attempt(apiGet<SpaceDto>(`/spaces/${encodeURIComponent(space)}`, { anonymous: true })),
    attempt(getPosts(space, { page, pageSize: 12 }, true)),
  ]);
  if (!info.ok) {
    if (info.error.isNotFound) notFound();
    throw info.error;
  }
  if (!posts.ok) {
    if (posts.error.isNotFound) notFound();
    throw posts.error;
  }
  return (
    <div className="mx-auto max-w-6xl px-5 py-10">
      <h1 className="flex items-center gap-3 text-3xl font-semibold">
        {info.data.icon && <SpaceIcon icon={info.data.icon} className="size-9 shrink-0" />}
        {info.data.name}
      </h1>
      <p className="mt-2 mb-6 text-sm text-muted-foreground">{info.data.description}</p>
      <PostList posts={posts.data.items} hrefSuffix="?from=public" emptyTitle="还没有公开文章" />
      <PostPagination page={page} totalPages={posts.data.totalPages} buildHref={n => `/${space}/public?page=${n}`} />
    </div>
  );
}
