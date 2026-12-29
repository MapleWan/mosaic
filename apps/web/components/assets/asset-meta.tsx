import {
  DownloadIcon,
  GitForkIcon,
  SparklesIcon,
  UserIcon,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type {
  AssetGenerationMethod,
  AssetScope,
  AssetStatus,
  MemoryCategory,
} from "@maple/shared";

/**
 * 资产展示层的共享元信息：类别 / 状态 / scope / 生成方式的中文标签与配色。
 *
 * 配色沿用 UI 规范：
 * - 类别：preference=蓝、fact=绿、lesson=橙；
 * - 状态：pending=黄、active=绿、archived=灰、stale=红。
 * Badge 组件本身只有语义 variant，这里用 Tailwind 着色类覆盖，保持全站一致的柔和底 + 描边风格。
 */

export const SECTION_LABEL = { inbox: "待确认", memory: "记忆", rule: "规则", skill: "技能" };

export const CATEGORY_LABEL: Record<MemoryCategory, string> = {
  preference: "偏好",
  fact: "事实",
  lesson: "经验",
};

const CATEGORY_CLASS: Record<MemoryCategory, string> = {
  preference: "border-blue-500/25 bg-blue-500/12 text-blue-600 dark:text-blue-400",
  fact: "border-emerald-500/25 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  lesson: "border-amber-500/25 bg-amber-500/12 text-amber-600 dark:text-amber-500",
};

export const STATUS_LABEL: Record<AssetStatus, string> = {
  pending: "待确认",
  active: "生效",
  archived: "已归档",
  stale: "已过期",
};

const STATUS_CLASS: Record<AssetStatus, string> = {
  pending: "border-yellow-500/30 bg-yellow-500/15 text-yellow-700 dark:text-yellow-400",
  active: "border-emerald-500/25 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  archived: "border-border bg-muted text-muted-foreground",
  stale: "border-destructive/25 bg-destructive/12 text-destructive",
};

export const SCOPE_LABEL: Record<AssetScope, string> = {
  user: "用户级",
  project: "项目级",
};

/** 生成方式：中文标签与来源图标（ai=Sparkles / human=User / imported=Download / derived=GitFork） */
export const GENERATION_METHOD_LABEL: Record<AssetGenerationMethod, string> = {
  ai: "AI 生成",
  human: "人工编写",
  imported: "外部导入",
  derived: "派生",
};

export const GENERATION_METHOD_ICON: Record<AssetGenerationMethod, LucideIcon> = {
  ai: SparklesIcon,
  human: UserIcon,
  imported: DownloadIcon,
  derived: GitForkIcon,
};

export function CategoryBadge({ category }: { category: MemoryCategory | null }) {
  if (!category) return null;
  return (
    <Badge variant="outline" className={cn("font-normal", CATEGORY_CLASS[category])}>
      {CATEGORY_LABEL[category]}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: AssetStatus }) {
  return (
    <Badge variant="outline" className={cn("font-normal", STATUS_CLASS[status])}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}

/** 当前版本号徽标：等宽小字号，与类别 / 状态 badge 同排使用 */
export function VersionBadge({ version }: { version: number }) {
  return (
    <span
      title={`当前版本 v${version}`}
      className="inline-flex items-center rounded-full border border-border/60 bg-muted px-1.5 py-0.5 font-mono text-[0.65rem] leading-none text-muted-foreground tabular-nums"
    >
      v{version}
    </span>
  );
}

/** 把逗号分隔的 tags 字符串拆成数组（去空白、去空项） */
export function parseTags(tags: string): string[] {
  if (!tags) return [];
  return Array.from(new Set(tags.split(",").map((tag) => tag.trim()).filter(Boolean)));
}
