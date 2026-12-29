import type { Metadata } from "next";

import { AssetCollection, type AssetPageProps } from "@/components/assets/asset-collection";

export const metadata: Metadata = {
  title: "技能 · 资产",
  description: "导入并管理 agent 的技能包：上传 zip 或技能文件夹（含 SKILL.md），点击进入全页编辑器。",
  robots: { index: false, follow: false },
};

export default function AssetsSkillsPage({ searchParams }: AssetPageProps) {
  return <AssetCollection section="skill" searchParams={searchParams} />;
}
