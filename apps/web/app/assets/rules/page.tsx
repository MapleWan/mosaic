import type { Metadata } from "next";

import { AssetCollection, type AssetPageProps } from "@/components/assets/asset-collection";

export const metadata: Metadata = {
  title: "规则 · 资产",
  description: "管理长期生效的编码规则：由记忆晋升而来，或手动沉淀，同步给所有编码会话。",
  robots: { index: false, follow: false },
};

export default function AssetsRulesPage({ searchParams }: AssetPageProps) {
  return <AssetCollection section="rule" searchParams={searchParams} />;
}
