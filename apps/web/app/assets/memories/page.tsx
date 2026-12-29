import type { Metadata } from "next";

import { AssetCollection, type AssetPageProps } from "@/components/assets/asset-collection";

export const metadata: Metadata = {
  title: "记忆 · 资产",
  description: "管理已确认的记忆：按类别、作用域与状态筛选，编辑、归档或晋升为规则。",
  robots: { index: false, follow: false },
};

export default function AssetsMemoriesPage({ searchParams }: AssetPageProps) {
  return <AssetCollection section="memory" searchParams={searchParams} />;
}
