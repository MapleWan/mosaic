import { PageHeaderSkeleton, PostListSkeleton } from "@/components/layout/page-skeleton";

export default function Loading() {
  return (
    <div role="status" aria-label="加载中" className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <PageHeaderSkeleton titleWidth="w-40" lines={1} />
      <PostListSkeleton />
    </div>
  );
}
