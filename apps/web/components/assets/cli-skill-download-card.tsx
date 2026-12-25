"use client";

import * as React from "react";
import { DownloadIcon, WrenchIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SkillReleaseInfo } from "@/lib/cli-release";
import { formatFileSize } from "@/lib/format";

type CliSkillDownloadCardProps = {
  release: SkillReleaseInfo | null;
};

/**
 * CLI 使用技能包下载卡片（/assets/tokens 页，CLI 安装包下方）。
 *
 * 技能教编码助手（Claude Code / Codex / Cursor / Qoder / Trae）使用 mosaic CLI
 * 管理云端资产。技能包由 `pnpm build:cli:skill` 同步到 apps/web/public/downloads/，
 * 清单 skill-release.json 决定是否展示下载入口；未生成时给出禁用态提示。
 */
export function CliSkillDownloadCard({ release }: CliSkillDownloadCardProps) {
  const id = React.useId();
  const sizeLabel = release ? formatFileSize(release.size) : "";

  return (
    <section aria-labelledby={`${id}-skill`} className="glass-panel p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id={`${id}-skill`}
            className="flex items-center gap-2 font-serif text-lg font-medium tracking-tight"
          >
            <WrenchIcon className="size-4 text-primary" aria-hidden />
            CLI 使用技能包
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            教编码助手（Claude Code / Codex / Cursor / Qoder / Trae）用 mosaic CLI 管理记忆、规则、技能与知识检索的
            Agent Skill，附带技能打包脚本。
          </p>
        </div>

        {release ? (
          <Button asChild className="rounded-full">
            <a
              href={`/downloads/${encodeURIComponent(release.filename)}`}
              download={release.filename}
            >
              <DownloadIcon aria-hidden />
              下载技能包
            </a>
          </Button>
        ) : (
          <Button type="button" disabled className="rounded-full">
            <DownloadIcon aria-hidden />
            技能包暂未发布
          </Button>
        )}
      </div>

      {release ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <Badge variant="outline" className="font-mono font-normal">
            v{release.version}
          </Badge>
          <span>{release.title}</span>
          <span className="font-mono">· {release.filename}</span>
          {sizeLabel ? <span>· {sizeLabel}</span> : null}
          {release.sha256 ? (
            <span className="font-mono" title={`SHA-256: ${release.sha256}`}>
              · SHA-256 {release.sha256.slice(0, 12)}…
            </span>
          ) : null}
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          技能包尚未生成，请稍后重试或联系管理员。
        </p>
      )}
    </section>
  );
}
