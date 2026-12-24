"use client";

import * as React from "react";
import { DownloadIcon, TerminalIcon } from "lucide-react";

import { CopyButton } from "@/components/images/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CliReleaseInfo } from "@/lib/cli-release";

type CliDownloadCardProps = {
  release: CliReleaseInfo | null;
};

/** 字节数 → 可读体积（离线包通常几百 KB，只在 KB / MB 档位展示） */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * CLI 离线安装包下载卡片（/assets/tokens 页顶部）。
 *
 * 离线包由 `pnpm build:cli:offline` 同步到 apps/web/public/downloads/，
 * 清单 cli-release.json 决定是否展示下载入口；未生成时给出禁用态提示。
 */
export function CliDownloadCard({ release }: CliDownloadCardProps) {
  const id = React.useId();
  // origin 仅在浏览器可得，挂载后再填，避免服务端 / 客户端渲染不一致
  const [origin, setOrigin] = React.useState("");

  React.useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  // SSR 阶段拿不到真实域名，用占位符拼命令，挂载后再替换为当前 origin
  const base = origin || "<Mosaic 服务器地址>";
  const onlineInstallCommand = release
    ? `npm install -g ${base}/downloads/${encodeURIComponent(release.filename)}`
    : "";
  const offlineInstallCommand = release ? `npm install -g ./${release.filename}` : "";
  const loginCommand = `mosaic login --server ${base} --token msc_xxxxxxxx`;
  const sizeLabel = release ? formatBytes(release.size) : "";

  return (
    <section aria-labelledby={`${id}-cli`} className="glass-panel p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id={`${id}-cli`}
            className="flex items-center gap-2 font-serif text-lg font-medium tracking-tight"
          >
            <TerminalIcon className="size-4 text-primary" aria-hidden />
            CLI 离线安装包
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            内置全部依赖的单文件 npm 包，目标机器只需 Node ≥ 22，无需联网即可安装 mosaic CLI。
          </p>
        </div>

        {release ? (
          <Button asChild className="rounded-full">
            <a
              href={`/downloads/${encodeURIComponent(release.filename)}`}
              download={release.filename}
            >
              <DownloadIcon aria-hidden />
              下载离线包
            </a>
          </Button>
        ) : (
          <Button type="button" disabled className="rounded-full">
            <DownloadIcon aria-hidden />
            离线包暂未发布
          </Button>
        )}
      </div>

      {release ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <Badge variant="outline" className="font-mono font-normal">
              v{release.version}
            </Badge>
            <span className="font-mono">{release.filename}</span>
            {sizeLabel ? <span>· {sizeLabel}</span> : null}
            {release.sha256 ? (
              <span className="font-mono" title={`SHA-256: ${release.sha256}`}>
                · SHA-256 {release.sha256.slice(0, 12)}…
              </span>
            ) : null}
          </div>

          <ol className="mt-4 space-y-3">
            <li className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                1. 目标机器能访问本站点时，直接按 URL 安装（npm 会下载该 tarball）：
              </p>
              <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-border/60 bg-background/70 px-3 py-2">
                <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
                  {onlineInstallCommand}
                </code>
                <CopyButton value={onlineInstallCommand} className="shrink-0" />
              </div>
            </li>
            <li className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                2. 完全离线环境：下载上面的 .tgz 拷到目标机器后安装：
              </p>
              <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-border/60 bg-background/70 px-3 py-2">
                <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
                  {offlineInstallCommand}
                </code>
                <CopyButton value={offlineInstallCommand} className="shrink-0" />
              </div>
            </li>
            <li className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                3. 录入访问令牌登录（先在下方创建 PAT）：
              </p>
              <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-border/60 bg-background/70 px-3 py-2">
                <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
                  {loginCommand}
                </code>
                <CopyButton value={loginCommand} className="shrink-0" />
              </div>
            </li>
          </ol>
        </>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          离线包尚未生成，请稍后重试或联系管理员。
        </p>
      )}
    </section>
  );
}
