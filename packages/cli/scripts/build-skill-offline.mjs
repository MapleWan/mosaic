/**
 * 生成「mosaic CLI 使用技能」可下载压缩包并同步到 Web 站点。
 *
 * 技能源目录：skills/mosaic-asset-hub（SKILL.md + scripts/package-skill.sh）。
 * 打包复用技能自带的 scripts/package-skill.sh，保证与「上传到云端」的 zip 规则一致
 * （排除 .mosaic.json / 隐藏文件 / node_modules，保留可执行位）。
 *
 * 产物：
 *   - apps/web/public/downloads/mosaic-asset-hub-<version>.zip（/assets/tokens 页提供下载）
 *   - apps/web/public/downloads/skill-release.json（名称 / 版本 / 体积 / 校验和清单）
 *   - skills/mosaic-asset-hub.zip（仓库内稳定命名的技能包，保持同步）
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const cliDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(cliDir, '../..');
const skillName = 'mosaic-asset-hub';
const skillDir = path.join(repoRoot, 'skills', skillName);
const repoZipPath = path.join(repoRoot, 'skills', `${skillName}.zip`);
const webDownloadDir = path.join(repoRoot, 'apps/web/public/downloads');

/** 读取 SKILL.md frontmatter 中的字段（仅支持单行 `key: value`） */
function readFrontmatterField(content, field) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return '';
  const line = match[1].split(/\r?\n/).find((entry) => entry.startsWith(`${field}:`));
  return line ? line.slice(field.length + 1).trim() : '';
}

const skillMd = readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
const version = readFrontmatterField(skillMd, 'version') || '0.0.0';
let title = skillName;
try {
  const meta = JSON.parse(readFileSync(path.join(skillDir, '.mosaic.json'), 'utf8'));
  if (typeof meta.title === 'string' && meta.title.trim()) title = meta.title.trim();
} catch {
  // .mosaic.json 不存在或损坏时回退为目录名
}

const filename = `${skillName}-${version}.zip`;
const webZipPath = path.join(webDownloadDir, filename);

console.log(`[1/3] 打包技能 ${skillName} v${version} …`);
mkdirSync(webDownloadDir, { recursive: true });
execFileSync('bash', [path.join(skillDir, 'scripts/package-skill.sh'), skillDir, webZipPath], {
  cwd: repoRoot,
  stdio: 'inherit',
});

console.log('[2/3] 同步仓库内稳定命名 zip 并清理旧版本…');
copyFileSync(webZipPath, repoZipPath);
for (const old of readdirSync(webDownloadDir)) {
  if (old.startsWith(`${skillName}-`) && old.endsWith('.zip') && old !== filename) {
    rmSync(path.join(webDownloadDir, old));
  }
}

console.log('[3/3] 写入下载清单 skill-release.json…');
const manifest = {
  name: skillName,
  title,
  version,
  filename,
  size: statSync(webZipPath).size,
  sha256: createHash('sha256').update(readFileSync(webZipPath)).digest('hex'),
  generatedAt: new Date().toISOString(),
};
writeFileSync(
  path.join(webDownloadDir, 'skill-release.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

console.log(`\n技能包已生成：${webZipPath}`);
console.log('使用方式：');
console.log(`  导入云端：mosaic skill create --zip "./${filename}" --title "${title}"`);
console.log('  下发到本机 harness：mosaic sync');
