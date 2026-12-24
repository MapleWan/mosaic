/**
 * CLI 离线包发布信息（服务端读取）。
 *
 * 离线包由 `pnpm build:cli:offline`（packages/cli/scripts/build-offline.mjs）
 * 生成并同步到 apps/web/public/downloads/：一份 .tgz + 一份 cli-release.json 清单。
 * 页面按清单展示版本号 / 体积 / 校验和，避免在 Web 端硬编码 CLI 版本。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

export type CliReleaseInfo = {
  version: string;
  filename: string;
  size: number;
  sha256: string;
};

/** 清单路径候选：dev / build 的 cwd 在 apps/web，standalone 运行同样以 apps/web 为根；兜底仓库根启动 */
const MANIFEST_CANDIDATES = [
  path.join(process.cwd(), "public", "downloads", "cli-release.json"),
  path.join(process.cwd(), "apps", "web", "public", "downloads", "cli-release.json"),
];

export async function getCliRelease(): Promise<CliReleaseInfo | null> {
  for (const candidate of MANIFEST_CANDIDATES) {
    try {
      const raw = await readFile(candidate, "utf8");
      const parsed = JSON.parse(raw) as Partial<CliReleaseInfo>;
      if (typeof parsed.version !== "string" || typeof parsed.filename !== "string") {
        return null;
      }
      return {
        version: parsed.version,
        // 只取文件名，防止清单被篡改后拼出 ../ 之类越界路径
        filename: path.basename(parsed.filename),
        size: typeof parsed.size === "number" ? parsed.size : 0,
        sha256: typeof parsed.sha256 === "string" ? parsed.sha256 : "",
      };
    } catch {
      // 当前候选不存在，继续尝试下一个
    }
  }
  return null;
}
