"use client";

import * as React from "react";
import {
  AlertCircleIcon,
  CheckIcon,
  LibraryIcon,
  Loader2Icon,
  LockIcon,
  FileTextIcon,
  SearchIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { formatPostDate } from "@/lib/format";
import { toErrorMessage } from "@/lib/api/client";
import {
  assignPostsToSeries,
  listSeries,
  listSpacePosts,
  type SeriesPostListParams,
} from "@/lib/api/series";
import type { PostListItemDto, SeriesDto, SpaceDto } from "@maple/shared";

/** 服务端 pageSize 上限 50，超出的文章靠「加载更多」翻页取 */
const PAGE_SIZE = 50;
const MAX_IDS = 50;
/** 列表项在主列表 + 已加载页里的稳定标识 */
function postKey(post: PostListItemDto): string {
  return post.id;
}

type SeriesPostPickerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  space: SpaceDto;
  series: SeriesDto;
  /** 提交成功后回传最新的系列（主要是 postCount），由父组件更新列表 */
  onAssigned: (series: SeriesDto) => void;
};

/**
 * 批量把文章加入系列。
 *
 * - 列表来自 GET /spaces/:slug/posts（owner 视角含草稿与私密），默认只看未归系列的文章；
 * - 已属于本系列的文章显示为「已加入」且不可重复勾选；
 * - 提交走 PATCH /posts/series/assign，一个请求原子写完，不做逐篇循环；
 * - 移出系列仍按原路径在编辑器里改，本弹层只负责「加入」。
 */
export function SeriesPostPicker({
  open,
  onOpenChange,
  space,
  series,
  onAssigned,
}: SeriesPostPickerProps) {
  const id = React.useId();

  const [posts, setPosts] = React.useState<PostListItemDto[]>([]);
  const [page, setPage] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  const [listError, setListError] = React.useState<string | null>(null);

  const [selected, setSelected] = React.useState<Set<string>>(() => new Set());
  const [onlyUnassigned, setOnlyUnassigned] = React.useState(true);
  const [keyword, setKeyword] = React.useState("");
  const [startOrder, setStartOrder] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  const startOrderNumber = startOrder.trim() === "" ? null : Number(startOrder.trim());
  const startOrderError =
    startOrderNumber !== null &&
    (!Number.isInteger(startOrderNumber) || startOrderNumber < 1 || startOrderNumber > 10_000)
      ? "序号需为 1 – 10000 的整数"
      : null;

  /** 拉取一页并追加；失败时保留已有列表，只提示错误 */
  const loadPage = React.useCallback(
    async (nextPage: number, params: SeriesPostListParams) => {
      setLoading(true);
      setListError(null);
      try {
        const result = await listSpacePosts(space.slug, {
          pageSize: PAGE_SIZE,
          page: nextPage,
          ...params,
        });
        setPosts((prev) => {
          if (nextPage <= 1) return result.items;
          const seen = new Set(prev.map(postKey));
          return [...prev, ...result.items.filter((post) => !seen.has(postKey(post)))];
        });
        setPage(result.page);
        setTotalPages(result.totalPages);
      } catch (err) {
        setListError(toErrorMessage(err, "文章列表加载失败，请稍后重试"));
      } finally {
        setLoading(false);
      }
    },
    [space.slug],
  );

  // 打开弹层（或切换归属空间 / 系列 / 过滤口径）时重置分页与勾选，重新取第一页
  React.useEffect(() => {
    if (!open) return;
    setSelected(new Set());
    setStartOrder("");
    setKeyword("");
    setPage(0);
    setTotalPages(0);
    void loadPage(1, { noSeries: onlyUnassigned });
  }, [loadPage, onlyUnassigned, open, series.id, space.id]);

  function toggleSeriesFilter(next: boolean) {
    // 交给上面的 effect 统一重置并拉第一页，避免两处重复取数
    setOnlyUnassigned(next);
  }

  function togglePost(postId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(postId)) {
        next.delete(postId);
      } else if (next.size >= MAX_IDS) {
        toast.warning(`一次最多选 ${MAX_IDS} 篇`, { description: "先提交这一批，再选下一批。" });
        return prev;
      } else {
        next.add(postId);
      }
      return next;
    });
  }

  function toggleVisible(visible: PostListItemDto[]) {
    setSelected((prev) => {
      const next = new Set(prev);
      const pending = visible.filter((post) => !next.has(post.id));
      // 当前可见项都已勾选 → 取消勾选，否则补齐（受单次上限约束）
      if (pending.length === 0) {
        for (const post of visible) next.delete(post.id);
      } else {
        for (const post of visible) {
          if (next.size >= MAX_IDS) break;
          next.add(post.id);
        }
      }
      return next;
    });
  }

  const inThisSeries = React.useCallback(
    (post: PostListItemDto) => post.series?.slug === series.slug,
    [series.slug],
  );

  const visiblePosts = React.useMemo(() => {
    const term = keyword.trim().toLowerCase();
    if (!term) return posts;
    return posts.filter((post) => {
      const haystack = `${post.title} ${post.slug} ${post.tags.join(" ")}`.toLowerCase();
      return haystack.includes(term);
    });
  }, [keyword, posts]);

  /** 提交顺序 = 列表顺序（而非点击顺序），与 startOrder 的递增口径一致 */
  const selectedIds = React.useMemo(
    () => posts.filter((post) => selected.has(post.id) && !inThisSeries(post)).map((post) => post.id),
    [inThisSeries, posts, selected],
  );

  async function handleSubmit() {
    if (submitting || selectedIds.length === 0 || startOrderError) return;

    setSubmitting(true);
    setListError(null);
    try {
      await assignPostsToSeries({
        ids: selectedIds,
        seriesId: series.id,
        ...(startOrderNumber !== null ? { startOrder: startOrderNumber } : {}),
      });

      // postCount 由服务端算，重取一次；失败退化为本地累加，不至于让界面停在旧值
      let next: SeriesDto = { ...series, postCount: series.postCount + selectedIds.length };
      try {
        const latest = await listSeries(space.slug);
        const found = latest.find((item) => item.id === series.id);
        if (found) next = found;
      } catch {
        // 忽略：主写入已成功，计数稍后随首屏刷新
      }

      onAssigned(next);
      toast.success(`已把 ${selectedIds.length} 篇文章加入「${series.name}」`, {
        description:
          startOrderNumber !== null
            ? `序号从 ${startOrderNumber} 起按列表顺序递增`
            : "未指定序号，系列页按发布时间排列",
      });
      onOpenChange(false);
    } catch (err) {
      // 404 / 400 都保持弹层打开，让用户能改勾选或序号后重试
      setListError(toErrorMessage(err, "加入系列失败，请稍后重试"));
      toast.error(toErrorMessage(err, "加入系列失败，请稍后重试"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && onOpenChange(false)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>加入系列「{series.name}」</DialogTitle>
          <DialogDescription>
            从「{space.name}」里勾选文章，一次加入本系列。已属于其它系列的文章会被改到本系列。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-40 flex-1">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="按标题 / slug / 标签过滤已加载文章"
                className="h-8 pl-8 text-sm"
                aria-label="过滤文章"
              />
            </div>
            <Button
              type="button"
              variant={onlyUnassigned ? "secondary" : "ghost"}
              size="sm"
              className="rounded-full"
              onClick={() => toggleSeriesFilter(!onlyUnassigned)}
              aria-pressed={onlyUnassigned}
            >
              {onlyUnassigned ? "仅看未归系列" : "显示全部文章"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-full"
              onClick={() => toggleVisible(visiblePosts.filter((post) => !inThisSeries(post)))}
              disabled={loading || visiblePosts.every(inThisSeries)}
            >
              全选当前
            </Button>
          </div>

          <div className="max-h-[45vh] min-h-32 space-y-1.5 overflow-y-auto rounded-[var(--radius-md)] border border-border/60 bg-card/30 p-1.5">
            {visiblePosts.length === 0 && (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                {loading
                  ? "加载中…"
                  : posts.length === 0
                    ? onlyUnassigned
                      ? "这个空间的文章都已归入系列了。"
                      : "这个空间还没有文章。"
                    : "没有匹配的文章。"}
              </p>
            )}

            {visiblePosts.map((post) => {
              const joined = inThisSeries(post);
              const checked = joined || selected.has(post.id);
              return (
                <label
                  key={post.id}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] px-2.5 py-2 transition-colors hover:bg-accent/60",
                    joined && "cursor-default opacity-70 hover:bg-transparent",
                    checked && !joined && "bg-accent/70",
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
                    checked={checked}
                    disabled={joined || submitting}
                    onChange={() => togglePost(post.id)}
                    aria-label={post.title}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className="truncate text-sm font-medium">{post.title}</span>
                      {joined && (
                        <Badge variant="secondary" className="gap-1 font-normal">
                          <CheckIcon aria-hidden />
                          已加入
                        </Badge>
                      )}
                      {post.status === "draft" && (
                        <Badge variant="outline" className="gap-1 font-normal">
                          <FileTextIcon aria-hidden />
                          草稿
                        </Badge>
                      )}
                      {post.visibility === "private" && (
                        <Badge variant="outline" className="gap-1 font-normal">
                          <LockIcon aria-hidden />
                          私密
                        </Badge>
                      )}
                      {post.series && !joined && (
                        <span className="truncate text-xs text-muted-foreground">
                          现属「{post.series.name}」
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block font-mono text-[0.7rem] text-muted-foreground">
                      {formatPostDate(post)} · /{post.slug}
                    </span>
                  </span>
                </label>
              );
            })}

            {page < totalPages && (
              <div className="px-2.5 py-2 text-center">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={loading}
                  onClick={() => void loadPage(page + 1, { noSeries: onlyUnassigned })}
                >
                  {loading ? (
                    <Loader2Icon className="animate-spin" aria-hidden />
                  ) : (
                    <LibraryIcon aria-hidden />
                  )}
                  {loading ? "加载中…" : "加载更多"}
                </Button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              已选 <span className="font-mono tabular-nums">{selectedIds.length}</span> 篇
              {posts.length > 0 && page < totalPages ? "（未加载的文章需先「加载更多」）" : ""}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-start-order`} className="text-xs">
                起始序号（可选）
              </Label>
              <Input
                id={`${id}-start-order`}
                value={startOrder}
                inputMode="numeric"
                placeholder="留空则按发布时间"
                className="h-8 w-40 font-mono text-sm"
                onChange={(event) => setStartOrder(event.target.value)}
                aria-invalid={Boolean(startOrderError)}
              />
            </div>
          </div>

          {startOrderError && <p className="text-xs text-destructive">{startOrderError}</p>}

          {listError && (
            <p
              role="alert"
              className="flex items-start gap-1.5 rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
            >
              <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {listError}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            className="rounded-full"
            onClick={() => void handleSubmit()}
            disabled={submitting || selectedIds.length === 0 || Boolean(startOrderError)}
          >
            {submitting ? (
              <Loader2Icon className="animate-spin" aria-hidden />
            ) : (
              <LibraryIcon aria-hidden />
            )}
            {submitting ? "加入中…" : `加入 ${selectedIds.length} 篇`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
