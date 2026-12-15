"use client";

import * as React from "react";
import type { CSSProperties, ReactNode } from "react";
import { AlertCircleIcon, InboxIcon, Loader2Icon } from "lucide-react";

import { EmptyState } from "@/components/post/empty-state";
import { PostCard } from "@/components/post/post-card";
import { Button } from "@/components/ui/button";
import { api, toErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import type { Paginated, PostListItemDto } from "@maple/shared";

/** 哨兵距视口还有 320px 就开始取下一页，避免触底后出现等待空档 */
const SENTINEL_ROOT_MARGIN = "320px 0px";

/**
 * 滚动自动加载所需的取数描述。
 *
 * 必须是可序列化的纯数据（不能传函数）：PostList 由服务端页面渲染，
 * 函数无法跨 RSC → Client 边界传递。
 */
export type PostListInfinite = {
  /** 站内 API 路径（不含 /api 前缀），如 "/feed" 或 "/spaces/foo/posts" */
  path: string;
  /** 除 page / pageSize 外固定不变的查询参数（如 tagSlug / author） */
  query?: Record<string, string>;
  /** 与服务端首屏保持一致的每页条数 */
  pageSize: number;
  /** 服务端渲染的当前页码 */
  page: number;
  totalPages: number;
};

type PostListProps = {
  posts: PostListItemDto[];
  showSpace?: boolean;
  /** 透传给每张卡片详情链接的来源后缀（如 "?from=home"） */
  hrefSuffix?: string;
  showMarkers?: boolean;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  /** 单列 / 双列 / 三列 */
  columns?: 1 | 2 | 3;
  /** 传入后启用滚动自动加载：底部哨兵进入视口即追加下一页；不传则保持纯展示 */
  infinite?: PostListInfinite;
  className?: string;
};

type LoadStatus = "idle" | "loading" | "error";

/**
 * 文章网格：空数组时自动落到空状态，页面不必重复判断。
 *
 * 传入 `infinite` 后，列表底部挂一个 IntersectionObserver 哨兵：触底时用 fetch
 * 取下一页并把新文章追加到同一网格（沿用首屏的 pageSize 与 page 参数口径）。
 * 加载中 / 失败（带重试）/ 已到最后一页 三种状态都在哨兵旁渲染。
 * 页面底部的 PostPagination 保持不变，作为无 JS 与键盘可达的兜底。
 */
export function PostList({
  posts,
  showSpace = false,
  hrefSuffix = "",
  showMarkers = false,
  emptyTitle = "这里还没有文章",
  emptyDescription,
  emptyAction,
  columns = 2,
  infinite,
  className,
}: PostListProps) {
  // 同一份数据源 + 页码才对应同一批增量；URL 翻页或换标签时服务端会重传 posts
  const seed = infinite
    ? `${infinite.path}?${new URLSearchParams({
        ...infinite.query,
        page: String(infinite.page),
        pageSize: String(infinite.pageSize),
      }).toString()}#${infinite.totalPages}`
    : null;

  const [extra, setExtra] = React.useState<PostListItemDto[]>([]);
  const [loadedPage, setLoadedPage] = React.useState(infinite?.page ?? 1);
  const [totalPages, setTotalPages] = React.useState(infinite?.totalPages ?? 1);
  const [status, setStatus] = React.useState<LoadStatus>("idle");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [prevSeed, setPrevSeed] = React.useState(seed);

  // render 期修正 state（React 官方模式）：翻页后服务端换了首屏数据，
  // 上一页追加的增量必须清掉，否则会残留到新页里。
  if (prevSeed !== seed) {
    setPrevSeed(seed);
    setExtra([]);
    setLoadedPage(infinite?.page ?? 1);
    setTotalPages(infinite?.totalPages ?? 1);
    setStatus("idle");
    setErrorMessage(null);
  }

  const loadingRef = React.useRef(false);
  const abortRef = React.useRef<AbortController | null>(null);

  // 换页 / 卸载时掐掉在途请求，避免旧页的响应回来后污染新页
  React.useEffect(() => () => abortRef.current?.abort(), [seed]);

  const hasMore = infinite !== undefined && loadedPage < totalPages;

  const loadMore = React.useCallback(async () => {
    if (!infinite || !hasMore || loadingRef.current) return;

    loadingRef.current = true;
    setStatus("loading");
    setErrorMessage(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const search = new URLSearchParams(infinite.query);
      search.set("page", String(loadedPage + 1));
      search.set("pageSize", String(infinite.pageSize));

      const result = await api.get<Paginated<PostListItemDto>>(
        `${infinite.path}?${search.toString()}`,
        { signal: controller.signal },
      );

      setExtra((prev) => {
        const seen = new Set([...posts, ...prev].map((post) => post.id));
        const fresh = result.items.filter((post) => {
          if (seen.has(post.id)) return false;
          seen.add(post.id);
          return true;
        });
        return [...prev, ...fresh];
      });
      // 期间可能有文章被增删：以服务端回传的分页信息为准
      setTotalPages(result.totalPages);
      // 空页说明后端已无数据可给，直接收尾，避免哨兵仍可见时空转请求
      setLoadedPage(result.items.length === 0 ? result.totalPages : result.page);
      setStatus("idle");
    } catch (error) {
      if (controller.signal.aborted) return;
      setStatus("error");
      setErrorMessage(toErrorMessage(error, "加载更多文章失败，请稍后重试"));
    } finally {
      loadingRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [hasMore, infinite, loadedPage, posts]);

  const sentinelRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const element = sentinelRef.current;
    // 失败后不自动重试，交给用户点「重试」；到底后也不再观察
    if (!element || !hasMore || status === "error") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: SENTINEL_ROOT_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
    // loadMore 随 loadedPage 变化而重建 observer：observe 时会立即回调一次，
    // 因此一页内容不足一屏（哨兵始终可见）时也能自动续载，不会卡在第一页。
  }, [hasMore, loadMore, status]);

  const allPosts = extra.length > 0 ? [...posts, ...extra] : posts;

  if (allPosts.length === 0) {
    return (
      <EmptyState
        icon={<InboxIcon className="size-5" />}
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
      />
    );
  }

  return (
    <>
      <ul
        className={cn(
          "grid list-none gap-3 sm:gap-4",
          columns === 1 && "grid-cols-1",
          columns === 2 && "grid-cols-1 md:grid-cols-2",
          columns === 3 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 3xl:grid-cols-4",
          className,
        )}
      >
        {allPosts.map((post, index) => (
          <li
            key={post.id}
            className="motion-stagger min-w-0"
            // 首屏沿用原有错峰；后续追加的按批内偏移重新错峰，不会一整屏同时出现
            style={
              {
                "--motion-index": Math.min(
                  index < posts.length ? index : index - posts.length,
                  6,
                ),
              } as CSSProperties
            }
          >
            <PostCard
              post={post}
              showSpace={showSpace}
              hrefSuffix={hrefSuffix}
              showMarkers={showMarkers}
            />
          </li>
        ))}
      </ul>

      {infinite && (
        <>
          <div ref={sentinelRef} aria-hidden className="h-px w-full" />

          <div
            role="status"
            aria-live="polite"
            className="mt-6 flex min-h-8 items-center justify-center"
          >
            {status === "loading" && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                正在加载更多文章…
              </p>
            )}

            {status === "error" && (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <p className="flex items-center gap-1.5 text-xs text-destructive">
                  <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden />
                  {errorMessage}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  onClick={() => void loadMore()}
                >
                  重试
                </Button>
              </div>
            )}

            {status === "idle" && !hasMore && totalPages > 1 && (
              <p className="text-xs text-muted-foreground">已经到底了</p>
            )}
          </div>
        </>
      )}
    </>
  );
}
