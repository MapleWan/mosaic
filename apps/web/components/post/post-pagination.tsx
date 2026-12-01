import Link from "next/link";
import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

type PostPaginationProps = {
  page: number;
  totalPages: number;
  /** 由页面提供，负责保留其它 query 参数 */
  buildHref: (page: number) => string;
  className?: string;
};

/** 分页：只渲染上一页 / 下一页，页码信息做 aria-live 文本 */
export function PostPagination({ page, totalPages, buildHref, className }: PostPaginationProps) {
  if (totalPages <= 1) return null;

  const hasPrev = page > 1;
  const hasNext = page < totalPages;

  return (
    <nav aria-label="分页" className={className}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5">
        <div className="min-w-0">
          {hasPrev ? (
            <Button asChild variant="outline" className="rounded-full">
              <Link href={buildHref(page - 1)} rel="prev">
                <ArrowLeftIcon className="size-4" aria-hidden />
                上一页
              </Link>
            </Button>
          ) : (
            <Button variant="outline" className="rounded-full" disabled>
              <ArrowLeftIcon className="size-4" aria-hidden />
              上一页
            </Button>
          )}
        </div>

        <p className="text-xs text-muted-foreground" aria-live="polite">
          第 <span className="font-mono text-foreground">{page}</span> / {totalPages} 页
        </p>

        <div>
          {hasNext ? (
            <Button asChild variant="outline" className="rounded-full">
              <Link href={buildHref(page + 1)} rel="next">
                下一页
                <ArrowRightIcon className="size-4" aria-hidden />
              </Link>
            </Button>
          ) : (
            <Button variant="outline" className="rounded-full" disabled>
              下一页
              <ArrowRightIcon className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </nav>
  );
}
