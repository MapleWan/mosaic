"use client";

import * as React from "react";

import { Tabs } from "radix-ui";
import { cn } from "@/lib/utils";
import type { AssetFileDto, AssetRevisionDetailDto } from "@maple/shared";

/**
 * 版本对比视图：历史版本 vs 当前内容，行级 diff。
 *
 * 与 CLI 端 diff.ts 同思路——手写 LCS（最长公共子序列）动态规划，
 * 回溯生成「上下文 / 新增 / 删除」行序列；纯前端实现，不引入第三方依赖。
 * 内容规模上限 50_000 字符（约几千行），n*m 超过内存预算时退化为
 * 「整段删 + 整段增」，保证极端大文件不卡死页面。
 */

/** 主文件标识（与 file-tree / 编辑器共用同一语义） */
export const DIFF_MAIN_FILE = "SKILL.md";

/** LCS 动态规划矩阵的内存上限（格子数），超过则走退化路径 */
const MAX_DP_CELLS = 4_000_000;

type DiffRowType = "context" | "added" | "removed";

type DiffRow = {
  type: DiffRowType;
  text: string;
  /** 该行在旧内容中的行号（1 起）；不存在于旧内容时为 null */
  oldNo: number | null;
  /** 该行在新内容中的行号（同上） */
  newNo: number | null;
};

function splitLines(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split("\n");
}

function diffLines(oldText: string, newText: string): DiffRow[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const n = a.length;
  const m = b.length;
  const rows: DiffRow[] = [];

  if (n * m > MAX_DP_CELLS) {
    for (let i = 0; i < n; i += 1) {
      rows.push({ type: "removed", text: a[i], oldNo: i + 1, newNo: null });
    }
    for (let j = 0; j < m; j += 1) {
      rows.push({ type: "added", text: b[j], oldNo: null, newNo: j + 1 });
    }
    return rows;
  }

  // dp[i * width + j] = a[i..] 与 b[j..] 的 LCS 长度，一维滚动存储
  const width = m + 1;
  const dp = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        a[i] === b[j]
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      rows.push({ type: "context", text: a[i], oldNo: i + 1, newNo: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      rows.push({ type: "removed", text: a[i], oldNo: i + 1, newNo: null });
      i += 1;
    } else {
      rows.push({ type: "added", text: b[j], oldNo: null, newNo: j + 1 });
      j += 1;
    }
  }
  for (; i < n; i += 1) rows.push({ type: "removed", text: a[i], oldNo: i + 1, newNo: null });
  for (; j < m; j += 1) rows.push({ type: "added", text: b[j], oldNo: null, newNo: j + 1 });
  return rows;
}

const ROW_CLASS: Record<DiffRowType, string> = {
  context: "text-foreground/75",
  added: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  removed: "bg-destructive/10 text-destructive",
};

const ROW_SIGN: Record<DiffRowType, string> = {
  context: " ",
  added: "+",
  removed: "-",
};

function DiffRows({ rows }: { rows: DiffRow[] }) {
  if (rows.every((row) => row.type === "context")) {
    return (
      <p className="rounded-[var(--radius-md)] border border-border/60 bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
        该部分与当前版本一致，无差异。
      </p>
    );
  }

  const added = rows.reduce((count, row) => (row.type === "added" ? count + 1 : count), 0);
  const removed = rows.reduce((count, row) => (row.type === "removed" ? count + 1 : count), 0);

  return (
    <div>
      <p className="mb-2 font-mono text-xs tabular-nums">
        <span className="text-emerald-600 dark:text-emerald-400">+{added}</span>{" "}
        <span className="text-destructive">-{removed}</span>
      </p>
      <div className="max-h-[60vh] overflow-auto rounded-[var(--radius-md)] border border-border/70 bg-background/60 font-mono text-xs leading-5">
        <div className="min-w-max">
          {rows.map((row, index) => (
            <div key={index} className={cn("flex", ROW_CLASS[row.type])}>
              <span className="w-10 shrink-0 pr-1.5 text-right text-muted-foreground/50 tabular-nums select-none">
                {row.oldNo ?? ""}
              </span>
              <span className="w-10 shrink-0 pr-1.5 text-right text-muted-foreground/50 tabular-nums select-none">
                {row.newNo ?? ""}
              </span>
              <span className="w-4 shrink-0 select-none">{ROW_SIGN[row.type]}</span>
              <span className="pr-4 whitespace-pre">{row.text.length > 0 ? row.text : " "}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

type VersionDiffProps = {
  /** 历史版本详情（content + filesSnapshot） */
  revision: AssetRevisionDetailDto;
  /** 当前主文件内容（以服务端返回为准） */
  currentContent: string;
  /** 当前附属文件（以服务端返回为准） */
  currentFiles: AssetFileDto[];
};

/** 单个对比 tab 的输入：value 需要防撞（加前缀），label 直接展示 */
type DiffTab = {
  value: string;
  label: string;
  /** 旧内容（历史版本）；null 视为空 → 整段新增 */
  old: string | null;
  /** 当前内容；null 视为空 → 整段删除 */
  current: string | null;
};

/**
 * 版本 diff：主文件 tab + 各附属文件 tab；历史版本里存在、当前已删除的
 * 文件也保留 tab（整段红），让删除动作同样有迹可循。
 */
export function VersionDiff({ revision, currentContent, currentFiles }: VersionDiffProps) {
  const tabs = React.useMemo<DiffTab[]>(() => {
    const snapshot = new Map(revision.filesSnapshot.map((file) => [file.path, file.content] as const));
    const items: DiffTab[] = [
      { value: DIFF_MAIN_FILE, label: DIFF_MAIN_FILE, old: revision.content, current: currentContent },
    ];
    for (const file of currentFiles) {
      if (file.path === DIFF_MAIN_FILE) continue;
      items.push({
        value: file.path,
        label: file.path,
        old: snapshot.get(file.path) ?? null,
        current: file.content,
      });
    }
    for (const file of revision.filesSnapshot) {
      if (file.path === DIFF_MAIN_FILE) continue;
      if (currentFiles.some((item) => item.path === file.path)) continue;
      items.push({
        value: `deleted:${file.path}`,
        label: `${file.path}（已删除）`,
        old: file.content,
        current: null,
      });
    }
    return items;
  }, [revision, currentContent, currentFiles]);

  return (
    <Tabs.Root defaultValue={DIFF_MAIN_FILE} className="flex flex-col gap-4">
      <Tabs.List aria-label="对比文件" className="section-tabs flex flex-wrap gap-x-4">
        {tabs.map((tab) => (
          <Tabs.Trigger key={tab.value} value={tab.value} className="section-tab max-w-full font-mono text-xs whitespace-normal [overflow-wrap:anywhere]">
            {tab.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map((tab) => (
        <Tabs.Content key={tab.value} value={tab.value} className="text-sm">
          <DiffRows rows={diffLines(tab.old ?? "", tab.current ?? "")} />
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
