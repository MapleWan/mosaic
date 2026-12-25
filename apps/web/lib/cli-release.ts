/**
 * CLI 离线包与配套技能包的发布信息（服务端读取）。
 *
 * 离线包由 `pnpm build:cli:offline`（packages/cli/scripts/build-offline.mjs）
 * 生成并同步到 apps/web/public/downloads/：一份 .tgz + 一份 cli-release.json 清单。
 * CLI 使用技能包由 `pnpm build:cli:skill`（packages/cli/scripts/build-skill-offline.mjs）
 * 生成：一份 .zip + 一份 skill-release.json 清单。
 * 页面按清单展示版本号 / 体积 / 校验和，避免在 Web 端硬编码版本。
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

export type SkillReleaseInfo = {
  /** 技能目录名（也是压缩包内根目录名），如 mosaic-asset-hub */
  name: string;
  /** 技能标题（导入云端时作为默认标题），如 资产中枢管理 */
  title: string;
  version: string;
  filename: string;
  size: number;
  sha256: string;
};

/** 配套技能包清单文件名（与 cli-release.json 同目录） */
const SKILL_MANIFEST_FILENAME = "skill-release.json";

export async function getSkillRelease(): Promise<SkillReleaseInfo | null> {
  for (const cliManifest of MANIFEST_CANDIDATES) {
    const candidate = path.join(path.dirname(cliManifest), SKILL_MANIFEST_FILENAME);
    try {
      const raw = await readFile(candidate, "utf8");
      const parsed = JSON.parse(raw) as Partial<SkillReleaseInfo>;
      if (typeof parsed.version !== "string" || typeof parsed.filename !== "string") {
        return null;
      }
      return {
        name: typeof parsed.name === "string" && parsed.name ? parsed.name : "mosaic-asset-hub",
        title: typeof parsed.title === "string" && parsed.title ? parsed.title : "资产中枢管理",
        version: parsed.version,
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
