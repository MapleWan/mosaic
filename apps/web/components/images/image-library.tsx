"use client";

import * as React from "react";
import Link from "next/link";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FolderOpenIcon,
  ImageIcon,
  ImagesIcon,
  RefreshCwIcon,
  UploadIcon,
} from "lucide-react";

import { ImageDetailDialog } from "@/components/images/image-detail-dialog";
import { UploadPanel } from "@/components/images/upload-panel";
import { EmptyState } from "@/components/post/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toErrorMessage } from "@/lib/api/client";
import { fetchAllImages, imageThumbUrl, listImages } from "@/lib/api/images";
import { cn } from "@/lib/utils";
import type { ImageDto, ImageSource, Paginated, SpaceDto } from "@maple/shared";

const PAGE_SIZE = 12;
const UNASSIGNED = "unassigned";
const ALL = "all";

/** 图片库只展示素材库；对话附图从这里切过去回看 */
const SOURCE_LIBRARY: ImageSource = "library";
const SOURCE_AGENT: ImageSource = "agent";

type Filter = typeof ALL | typeof UNASSIGNED | string;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDay(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" }).format(date);
}

type ImageLibraryProps = {
  initialList: Paginated<ImageDto>;
  spaces: SpaceDto[];
  /** 用户默认空间：空间筛选与上传目标默认选中它，而不是「全部空间 / 未归类」 */
  defaultSpaceId?: string | null;
};

/**
 * 图片库主体。
 *
 * - 来源分两档：「写作素材」（默认）与「对话附图」；对话附图只回看，不提供上传；
 * - 素材库内再按「全部 / 未归类 / 具体空间」筛选；未归类在客户端过滤；
 * - 默认选中用户默认空间（与首页同口径）；首屏列表由服务端按同一空间取数；
 * - 服务端分页 + 客户端分页混合，页面大小 12；
 * - 上传成功回到第一页并刷新；删除后当前页空了自动回退一页。
 */
export function ImageLibrary({ initialList, spaces, defaultSpaceId = null }: ImageLibraryProps) {
  // 默认空间必须确实在自己的空间列表里才用，否则退回「全部空间」
  const defaultFilter: Filter =
    defaultSpaceId && spaces.some((space) => space.id === defaultSpaceId) ? defaultSpaceId : ALL;
  const [source, setSource] = React.useState<ImageSource>(SOURCE_LIBRARY);
  const [filter, setFilter] = React.useState<Filter>(defaultFilter);
  const [page, setPage] = React.useState(1);
  const [list, setList] = React.useState<Paginated<ImageDto>>(initialList);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [refreshKey, setRefreshKey] = React.useState(0);
  const [detail, setDetail] = React.useState<ImageDto | null>(null);
  const [detailOpen, setDetailOpen] = React.useState(false);

  const skipInitial = React.useRef(true);
  const requestSeq = React.useRef(0);
  const isAgentView = source === SOURCE_AGENT;

  const spaceNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const space of spaces) map.set(space.id, space.name);
    return map;
  }, [spaces]);

  React.useEffect(() => {
    if (skipInitial.current) {
      skipInitial.current = false;
      return;
    }

    let cancelled = false;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        if (isAgentView) {
          const data = await listImages({ source: SOURCE_AGENT, page, pageSize: PAGE_SIZE });
          if (cancelled || seq !== requestSeq.current) return;
          setList(data);
        } else if (filter === UNASSIGNED) {
          const all = await fetchAllImages();
          const unassigned = all.filter((image) => !image.spaceId);
          const totalPages = Math.max(1, Math.ceil(unassigned.length / PAGE_SIZE));
          const safePage = Math.min(page, totalPages);
          const items = unassigned.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
          if (cancelled || seq !== requestSeq.current) return;
          setList({
            items,
            page: safePage,
            pageSize: PAGE_SIZE,
            total: unassigned.length,
            totalPages,
          });
          if (safePage !== page) setPage(safePage);
        } else {
          const data = await listImages({
            spaceId: filter === ALL ? undefined : filter,
            page,
            pageSize: PAGE_SIZE,
          });
          if (cancelled || seq !== requestSeq.current) return;
          setList(data);
        }
      } catch (err) {
        if (cancelled || seq !== requestSeq.current) return;
        setError(toErrorMessage(err, "图片列表加载失败，请稍后重试"));
      } finally {
        if (!cancelled && seq === requestSeq.current) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [filter, page, refreshKey, isAgentView]);

  const refresh = React.useCallback(() => {
    setRefreshKey((key) => key + 1);
  }, []);

  const handleUploaded = React.useCallback(() => {
    setPage(1);
    setRefreshKey((key) => key + 1);
  }, []);

  const handleDeleted = React.useCallback(
    (id: string) => {
      setDetail(null);
      setList((prev) => {
        const items = prev.items.filter((image) => image.id !== id);
        return {
          ...prev,
          items,
          total: Math.max(0, prev.total - 1),
          totalPages: Math.max(1, Math.ceil(Math.max(0, prev.total - 1) / PAGE_SIZE)),
        };
      });
      if (page > 1 && list.items.length <= 1) {
        setPage((current) => Math.max(1, current - 1));
      } else {
        refresh();
      }
    },
    [list.items.length, page, refresh],
  );

  function handleFilterChange(value: string) {
    setFilter(value);
    setPage(1);
  }

  /** 换来源时把空间筛选复位：对话附图不归属任何空间，切回写作素材回到默认空间 */
  function handleSourceChange(value: string) {
    setSource(value === SOURCE_AGENT ? SOURCE_AGENT : SOURCE_LIBRARY);
    setFilter(defaultFilter);
    setPage(1);
  }

  const hasImages = list.total > 0;
  const filterSpaceName =
    filter !== ALL && filter !== UNASSIGNED ? (spaceNameById.get(filter) ?? null) : null;
  const filterLabel = isAgentView
    ? "对话附图"
    : filter === ALL
      ? "全部图片"
      : filter === UNASSIGNED
        ? "未归类图片"
        : filterSpaceName
          ? `「${filterSpaceName}」的图片`
          : "当前空间图片";
  // 上传目标跟随具体空间筛选；但「全部空间」回退到默认空间而不是未归类 ——
  // 否则默认视图下上传会静默落进未归类，用户经常传错地方
  const uploadSpaceId =
    filter === ALL
      ? defaultFilter === ALL
        ? null
        : defaultFilter
      : filter === UNASSIGNED
        ? null
        : filter;

  return (
    <div className="space-y-6">
      {isAgentView ? (
        <p className="rounded-[var(--radius-lg)] border border-border/70 bg-card/50 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
          对话附图由智能体对话自动保存，这里只做回看与复用；要往图片库加图请切回「写作素材」。
        </p>
      ) : (
        <UploadPanel
          spaces={spaces}
          defaultSpaceId={uploadSpaceId}
          onUploaded={() => handleUploaded()}
        />
      )}

      <section aria-labelledby="library-heading" className="space-y-4">
        <div className="glass-bar-inline flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="library-heading"
              className="mr-1 font-serif text-base font-medium tracking-tight"
            >
              图片库
            </h2>
            <Select value={source} onValueChange={handleSourceChange}>
              <SelectTrigger size="sm" className="max-w-36" aria-label="按来源筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SOURCE_LIBRARY}>写作素材</SelectItem>
                <SelectItem value={SOURCE_AGENT}>对话附图</SelectItem>
              </SelectContent>
            </Select>
            {!isAgentView && (
              <Select value={filter} onValueChange={handleFilterChange}>
                <SelectTrigger size="sm" className="max-w-48" aria-label="按空间筛选">
                  <FolderOpenIcon className="size-3.5 text-muted-foreground" aria-hidden />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>全部空间</SelectItem>
                  <SelectItem value={UNASSIGNED}>未归类</SelectItem>
                  {spaces.map((space) => (
                    <SelectItem key={space.id} value={space.id}>
                      {space.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Badge variant="secondary" className="font-mono">
              {list.total} 张
            </Badge>
            {loading && (
              <span className="text-xs text-muted-foreground" role="status">
                加载中…
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!isAgentView && (
              <Button asChild variant="outline" size="sm" className="rounded-full">
                <a href="#upload-panel">
                  <UploadIcon aria-hidden />
                  上传图片
                </a>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={refresh}
              disabled={loading}
              title="刷新列表"
            >
              <RefreshCwIcon className={cn(loading && "animate-spin")} aria-hidden />
              <span className="sr-only">刷新列表</span>
            </Button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <span>{error}</span>
            <Button type="button" variant="outline" size="sm" onClick={refresh}>
              重试
            </Button>
          </div>
        )}

        {!error && list.items.length === 0 && (
          <EmptyState
            icon={<ImagesIcon className="size-5" />}
            title={
              isAgentView
                ? "还没有对话附图"
                : hasImages
                  ? `没有${filterLabel}`
                  : filter === ALL
                    ? "图片库还是空的"
                    : "这个筛选下没有图片"
            }
            description={
              isAgentView
                ? "在智能体对话里发图提问后，图片会自动存到这里，方便回看与复用。"
                : filter === ALL && !hasImages
                  ? "上传第一张图片后，可以在文章里直接引用；上传时会自动生成缩略图。"
                  : "换个筛选条件，或先上传图片到目标空间。"
            }
            action={
              isAgentView ? (
                <Button asChild variant="outline" className="rounded-full">
                  <Link href="/agents">去问智能体</Link>
                </Button>
              ) : (
                <>
                  <Button asChild variant="outline" className="rounded-full">
                    <a href="#upload-panel">
                      <UploadIcon aria-hidden />
                      去上传
                    </a>
                  </Button>
                  {filter !== ALL && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="rounded-full"
                      onClick={() => handleFilterChange(ALL)}
                    >
                      查看全部图片
                    </Button>
                  )}
                </>
              )
            }
          />
        )}

        {list.items.length > 0 && (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {list.items.map((image) => {
              const name = image.spaceId ? (spaceNameById.get(image.spaceId) ?? "未知空间") : "未归类";
              return (
                <li key={image.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setDetail(image);
                      setDetailOpen(true);
                    }}
                    className={cn(
                      "group flex w-full flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border/70 bg-card/60 text-left transition-colors",
                      "hover:border-primary/40 hover:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
                    )}
                  >
                    <span className="relative block aspect-[4/3] w-full overflow-hidden bg-muted/50">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={imageThumbUrl(image.id)}
                        alt={image.originalName}
                        width={image.width}
                        height={image.height}
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                      {image.source === "agent" ? (
                        <Badge
                          variant="outline"
                          className="absolute top-1.5 left-1.5 bg-background/85 text-[0.65rem] backdrop-blur"
                        >
                          对话附图
                        </Badge>
                      ) : !image.spaceId ? (
                        <Badge
                          variant="outline"
                          className="absolute top-1.5 left-1.5 bg-background/85 text-[0.65rem] backdrop-blur"
                        >
                          未归类
                        </Badge>
                      ) : null}
                    </span>

                    <span className="flex min-w-0 flex-col gap-1 p-2.5">
                      <span className="truncate text-xs font-medium" title={image.originalName}>
                        {image.originalName}
                      </span>
                      <span className="truncate font-mono text-[0.65rem] text-muted-foreground">
                        {image.width}×{image.height} · {formatBytes(image.sizeBytes)}
                      </span>
                      <span className="flex items-center justify-between gap-2 text-[0.65rem] text-muted-foreground">
                        <span className="truncate">{formatDay(image.createdAt)}</span>
                        {image.spaceId && (
                          <span className="max-w-[45%] truncate rounded-full bg-muted px-1.5 py-0.5">
                            {name}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {list.totalPages > 1 && (
          <nav
            aria-label="图片分页"
            className="flex flex-wrap items-center justify-center gap-2 pt-2"
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={list.page <= 1 || loading}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ChevronLeftIcon aria-hidden />
              上一页
            </Button>
            <span className="font-mono text-xs text-muted-foreground">
              第 {list.page} / {list.totalPages} 页
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={list.page >= list.totalPages || loading}
              onClick={() => setPage((current) => Math.min(list.totalPages, current + 1))}
            >
              下一页
              <ChevronRightIcon aria-hidden />
            </Button>
          </nav>
        )}

        {list.items.length > 0 && filter !== ALL && (
          <p className="text-center text-xs text-muted-foreground">
            当前显示{filterLabel} {list.total} 张
            <button
              type="button"
              onClick={() => handleFilterChange(ALL)}
              className="ml-2 underline underline-offset-4 hover:text-foreground"
            >
              清除筛选
            </button>
          </p>
        )}

        {list.items.length > 0 && filter === ALL && (
          <p className="text-center text-xs text-muted-foreground">
            <ImageIcon className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
            {isAgentView
              ? "点击任意图片查看大图或复制链接；删除后对应会话里的缩略图会显示破图"
              : "点击任意图片查看大图、复制 Markdown 或删除"}
          </p>
        )}
      </section>

      <ImageDetailDialog
        image={detail}
        open={detailOpen}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open) setDetail(null);
        }}
        spaceName={
          detail?.source === "agent"
            ? "对话附图"
            : detail?.spaceId
              ? (spaceNameById.get(detail.spaceId) ?? "未知空间")
              : "未归类"
        }
        onDeleted={handleDeleted}
      />
    </div>
  );
}
