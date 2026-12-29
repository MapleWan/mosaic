import type { Metadata } from "next";

import { AssetCollection, type AssetPageProps } from "@/components/assets/asset-collection";

export const metadata: Metadata = {
  title: "资产",
  description: "策展 agent 为你捕获的记忆、规则与技能：确认收件箱、管理生效资产、同步给编码助手。",
  robots: { index: false, follow: false },
};

export default function AssetsInboxPage({ searchParams }: AssetPageProps) {
  return <AssetCollection section="inbox" searchParams={searchParams} />;
}
