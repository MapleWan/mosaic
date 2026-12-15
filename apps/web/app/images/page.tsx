import type { Metadata } from "next";
import Link from "next/link";
import { ImagesIcon, SettingsIcon } from "lucide-react";

import { ImageLibrary } from "@/components/images/image-library";
import { PageError } from "@/components/layout/page-error";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type { ImageDto, Paginated, SpaceDto } from "@maple/shared";

export const metadata: Metadata = {
  title: "图片库",
  description: "上传、筛选与引用站点图片。",
  robots: { index: false, follow: false },
};

export default async function ImagesPage() {
  const access = await requireUser("/images");
  if (!access.ok) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6">
        <PageError
          error={access.error}
          title="图片库暂时打不开"
          description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
          retryHref="/images"
        />
      </div>
    );
  }

  // 先拉自己的空间：默认空间决定了首屏图片筛选与上传目标，也决定首屏列表按哪个空间取
  const spacesResult = await attempt(apiGet<SpaceDto[]>("/spaces?mine=true"));
  const spaces = spacesResult.ok ? spacesResult.data : [];

  // 默认空间口径与首页一致：个人资料里的「默认空间」优先，未设置时回退到排序最前的自有空间
  const defaultSpace =
    spaces.find((space) => space.id === access.viewer.user?.defaultSpaceId) ??
    spaces.find((space) => space.canManage) ??
    null;

  // 首屏列表必须按默认空间取数，否则筛选器选中的空间和列表内容对不上
  const query = new URLSearchParams({ page: "1", pageSize: "12" });
  if (defaultSpace) query.set("spaceId", defaultSpace.id);
  const listResult = await attempt(apiGet<Paginated<ImageDto>>(`/images?${query.toString()}`));

  return (
    <div className="mx-auto w-full max-w-page px-4 py-10 sm:px-6 sm:py-12">
      <header className="glass-panel mb-6 flex flex-col gap-5 p-6 sm:flex-row sm:items-end sm:justify-between sm:p-8">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
            <ImagesIcon className="size-3.5" aria-hidden />
            Library
          </p>
          <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
            图片库
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            上传的图片按空间归类，写文章时复制 Markdown 直接引用；智能体对话里发过的图可在来源切到「对话附图」回看。
          </p>
        </div>

        <Button asChild variant="outline" size="sm" className="rounded-full self-start sm:self-auto">
          <Link href="/settings">
            <SettingsIcon aria-hidden />
            个人资料
          </Link>
        </Button>
      </header>

      {listResult.ok ? (
        <ImageLibrary
          initialList={listResult.data}
          spaces={spaces}
          defaultSpaceId={defaultSpace?.id ?? null}
        />
      ) : (
        <PageError
          error={listResult.error}
          title="图片库暂时打不开"
          description="图片列表接口不可用，请确认后端服务后重试。"
          retryHref="/images"
        />
      )}

      {!spacesResult.ok && listResult.ok && (
        <p className="mt-4 rounded-[var(--radius-lg)] border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
          空间列表加载失败，空间筛选与「上传到空间」暂不可用。
        </p>
      )}
    </div>
  );
}
