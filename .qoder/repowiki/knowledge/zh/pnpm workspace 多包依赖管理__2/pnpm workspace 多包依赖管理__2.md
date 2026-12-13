---
kind: dependency_management
name: pnpm workspace 多包依赖管理
category: dependency_management
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - pnpm-lock.yaml
    - .nvmrc
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 使用的系统/方法

仓库采用 **pnpm workspace** 作为统一的依赖管理与安装工具，根目录的 `package.json` 通过 `packageManager: "pnpm@12.10.1"` 与 `engines.node >=22.12` 锁定 pnpm 与 Node 版本；工作区配置在 `pnpm-workspace.yaml` 中声明 `apps/*` 与 `packages/*` 两个 glob 模式。所有第三方依赖以精确版本号（如 `"@nestjs/common": "12.6.3"`）或受限范围（如 `"^1.5.4"`）写在各子包的 `package.json` 的 `dependencies` / `devDependencies` 中，实际安装结果由根级 `pnpm-lock.yaml` 锁住。

## 2. 关键文件

- 根级：`package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`.nvmrc`（Node 版本来源）、`.dockerignore`。
- 应用包：`apps/api/package.json`、`apps/web/package.json`、`apps/admin/package.json`。
- 共享包：`packages/shared/package.json`（通过 `exports` 暴露 `./dist/index.js` 与类型定义）。
- 原生构建白名单：`pnpm-workspace.yaml` 中的 `allowBuilds` 与 `minimumReleaseAgeExclude`。

## 3. 架构与约定

### 3.1 工作区结构

```text
apps/
  api/      -> @maple/api   (NestJS)
  web/      -> @maple/web   (Next.js)
  admin/    -> @maple/admin (Vue3 + Vite)
packages/
  shared/   -> @maple/shared (纯 TS 类型/常量库)
```

根 `package.json` 的脚本统一通过 `pnpm --filter <pkg>` 调用各子包脚本，例如 `build` 依次执行 `@maple/shared` → `@maple/api` → `@maple/web` → `@maple/admin` 的 build，`typecheck` 先 build shared 再 `-r typecheck` 递归检查所有包。

### 3.2 内部包引用

跨包依赖使用 pnpm workspace protocol：
- `apps/api`、`apps/web`、`apps/admin` 均声明 `"@maple/shared": "workspace:*"`。
- `packages/shared` 自身不引用其他 workspace 包，仅依赖 `zod`，并通过 `files: ["dist"]` 与 `exports` 字段控制发布产物。

### 3.3 原生模块与构建脚本豁免

由于 pnpm 默认阻断依赖的安装脚本（install scripts），`pnpm-workspace.yaml` 显式允许以下包执行构建：

- `@node-rs/argon2`
- `@prisma/client`
- `@prisma/engines`
- `esbuild`
- `prisma`
- `sharp`

这些包在 `apps/api/package.json` 中均有对应依赖（如 `@node-rs/argon2`、`prisma`、`@prisma/client`、`sharp`）。

### 3.4 供应链冷却期豁免

`pnpm-workspace.yaml` 通过 `minimumReleaseAgeExclude` 为三个较新发布的精确版本包豁免 pnpm 默认的“最小发布年龄”安全策略：

- `@aws-sdk/client-s3@3.1181.0`
- `@langchain/langgraph-sdk@1.18.1`
- `@langchain/langgraph@1.8.0`

## 4. 约定与约束

- **包管理器锁定**：根 `package.json` 声明 `packageManager: "pnpm@12.10.1"`，CI/开发环境应使用该 pnpm 版本。
- **Node 版本约束**：根 `package.json` 的 `engines.node >=22.12` 强制运行环境。
- **依赖版本风格**：生产依赖普遍使用**精确版本字符串**（如 `"12.6.3"`、`"7.10.1"`、`"19.3.1"`），少数生态内保持兼容范围的包使用 `^`（如 `vue`、`vite`、`shiki`、`shadcn`）。所有变更需体现在 `pnpm-lock.yaml` 中。
- **内部包协议**：跨包引用一律使用 `"workspace:*"`，禁止硬编码路径或 npm registry 上的真实版本。
- **共享包发布契约**：`packages/shared` 只将 `dist` 目录纳入发布，并通过 `exports` 提供 ESM (`import`) 与 `.d.ts` 类型入口，消费方通过 `@maple/shared` 引入。
- **原生构建白名单**：只有 `pnpm-workspace.yaml` 中 `allowBuilds` 列出的包才允许执行 install script，其余包被默认阻断——新增需要编译原生二进制的新依赖时，必须在此处登记。
- **供应链安全策略**：对 `minimumReleaseAgeExclude` 的修改属于安全策略变更，新增条目需明确说明为何该包可豁免。
- **Docker 构建**：各 `apps/*/Dockerfile` 与根 `docker-compose.yml` 负责把已安装的依赖与代码打包进镜像，依赖安装阶段同样基于 pnpm（由 `pnpm-lock.yaml` 保证可重现）。

## 5. 未观察到的内容

- 未发现私有 npm registry 配置（如 `.npmrc`、`registry:` 字段）或 GOPRIVATE 等 Go 相关配置（本项目非 Go 项目）。
- 未发现 vendored 第三方源码目录（无 `vendor/`、`third_party/` 等），全部依赖通过 pnpm 从 registry 拉取并落盘到各包的 `node_modules` 及根 `node_modules`。
- 未发现独立的依赖更新自动化脚本（如 Dependabot、Renovate 配置文件），依赖升级由人工维护 `package.json` 与 `pnpm-lock.yaml`。
