import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LayoutGridIcon } from "lucide-react";

import { EmptyState } from "@/components/post/empty-state";
import { PageError } from "@/components/layout/page-error";
import { Button } from "@/components/ui/button";
import { attempt, getSiteSettingsSafe, getSpaces, getViewerSafe } from "@/lib/api/public";
import { FALLBACK_SITE_NAME, pageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettingsSafe();
  const siteName = settings.siteTitle?.trim() || FALLBACK_SITE_NAME;

  return {
    ...pageMetadata({
      title: siteName,
      description: settings.siteDescription,
      path: "/",
      siteName,
    }),
    title: { absolute: `${siteName} · 写作空间` },
  };
}

export default async function HomePage() {
  const [viewer, spacesResult] = await Promise.all([getViewerSafe(), attempt(getSpaces())]);

  if (!spacesResult.ok) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6">
        <PageError
          error={spacesResult.error}
          title="空间打不开"
          retryHref="/"
          description={
            spacesResult.error.code === "NETWORK_ERROR"
              ? "首页需要空间数据才能确定入口。请确认 API 已启动，然后刷新重试。"
              : "后端返回了错误，稍后刷新再试。"
          }
        />
      </div>
    );
  }

  const defaultSpace = spacesResult.data[0];
  if (defaultSpace) redirect(`/${defaultSpace.slug}`);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6 sm:py-24">
      <EmptyState
        icon={<LayoutGridIcon className="size-5" />}
        title={viewer.canEdit ? "还没有创建空间" : "这里还没有公开内容"}
        description={
          viewer.canEdit
            ? "创建空间后，首页会自动进入排序最靠前的空间。"
            : "站长还没有公开任何空间。可以先去「关于」看看，或者稍后再来。"
        }
        action={
          <Button asChild variant="outline" className="rounded-full">
            <Link href={viewer.canEdit ? "/settings/spaces" : "/about"}>
              {viewer.canEdit ? "创建空间" : "看看关于页"}
            </Link>
          </Button>
        }
      />
    </div>
  );
}
