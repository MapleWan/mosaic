/**
 * 生成离线可安装的 npm tarball（.tgz）。
 *
 * 思路：用 esbuild 把 src/index.ts 连同 @maple/shared、zod、commander 一起打包成
 * 单文件 dist/index.js（Node 内置模块除外），再生成一份零 dependencies 的 package.json 执行 npm pack。
 * 这样在离线机器上执行 npm install（或 npm install -g）时不会向 registry 拉取任何依赖。
 */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const cliDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(cliDir, '../..');
const outDir = path.join(cliDir, 'release');
const pkg = JSON.parse(readFileSync(path.join(cliDir, 'package.json'), 'utf8'));

const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: 'inherit', env: process.env });

console.log('[1/4] 构建 @maple/shared 并检查 CLI 类型…');
run('pnpm', ['--filter', '@maple/shared', 'build'], repoRoot);
run('pnpm', ['--filter', '@maple/cli', 'typecheck'], repoRoot);

const staging = mkdtempSync(path.join(os.tmpdir(), 'mosaic-cli-pack-'));
try {
  const distDir = path.join(staging, 'dist');
  mkdirSync(distDir, { recursive: true });

  console.log('[2/4] esbuild 打包单文件产物（内联全部依赖）…');
  await build({
    entryPoints: [path.join(cliDir, 'src/index.ts')],
    outfile: path.join(distDir, 'index.js'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    // 兼容 CJS 依赖在 ESM 下的动态 require（放在 hashbang 之后）
    banner: {
      js: "import { createRequire as __mosaicCreateRequire } from 'node:module'; const require = __mosaicCreateRequire(import.meta.url);",
    },
    logLevel: 'warning',
  });
  chmodSync(path.join(distDir, 'index.js'), 0o755);

  // 发布用 package.json：对外包名为 mosaic-cli（不带 @maple scope），不带 private/dependencies
  const offlinePkg = {
    name: 'mosaic-cli',
    version: pkg.version,
    description: pkg.description,
    type: 'module',
    bin: { mosaic: './dist/index.js' },
    files: ['dist'],
    engines: pkg.engines,
    license: 'MIT',
  };
  writeFileSync(path.join(staging, 'package.json'), `${JSON.stringify(offlinePkg, null, 2)}\n`);

  console.log('[3/4] npm pack 生成离线包…');
  mkdirSync(outDir, { recursive: true });
  const packOut = execFileSync('npm', ['pack', '--pack-destination', outDir, '--json'], {
    cwd: staging,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const filename = JSON.parse(packOut)[0].filename;
  const tarballPath = path.join(outDir, filename);

  console.log(`\n[4/4] 离线包已生成：${tarballPath}`);
  // 清理旧的同名或旧命名 tarball，避免目录里留下过期包
  for (const old of readdirSync(outDir)) {
    if (old.endsWith('.tgz') && old !== filename) rmSync(path.join(outDir, old));
  }

  console.log('\n安装方式（目标机器只需 Node >= 22，无需联网）：');
  console.log(`  全局安装：npm install -g "${tarballPath}"`);
  console.log('  或安装到当前项目：npm install -D <上述 .tgz 路径>，然后用 npx mosaic --help');
} finally {
  rmSync(staging, { recursive: true, force: true });
}
