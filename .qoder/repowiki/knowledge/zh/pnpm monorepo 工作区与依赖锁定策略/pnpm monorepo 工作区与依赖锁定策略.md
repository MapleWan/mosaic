---
kind: dependency_management
name: pnpm monorepo 工作区与依赖锁定策略
category: dependency_management
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - pnpm-lock.yaml
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 使用的系统/工具

- **包管理器**: pnpm（版本 `12.10.1`，通过根 `package.json` 的 `packageManager` 字段和 `.nvmrc` 约束 Node ≥ 22.12）。
- **仓库结构**: pnpm workspace monorepo，由根目录 `pnpm-workspace.yaml` 声明：
  ```yaml
  packages:
    - apps/*
    - packages/*
  ```
  即 `apps/*`（api / web / admin）与 `packages/*`（shared）均为工作区成员。
- **锁文件**: 根目录 `pnpm-lock.yaml`（lockfileVersion `9.0`），记录所有包的精确版本、`integrity` 校验和以及工作区 link 关系；CI/构建应基于该锁文件安装以保证可复现。
- **私有 registry**: 未发现 `.npmrc` / `pnpm.config.*` 中的 `registry` 或 `private-registry` 配置，也未见 `GOPRIVATE` 等 Go 相关设置——项目未使用私有 npm registry，全部从公共源解析。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `package.json`（根） | 声明 `packageManager: pnpm@12.10.1`、`engines.node >=22.12`，并提供跨工作区的脚本入口（`dev` / `build` / `typecheck` / `db:*` / `infra:*` / `deploy*`） |
| `pnpm-workspace.yaml` | 声明工作区成员、`allowBuilds` 白名单、`minimumReleaseAgeExclude` 豁免列表 |
| `pnpm-lock.yaml` | 全仓依赖锁定文件 |
| `apps/api/package.json` | NestJS API 应用依赖（`@nestjs/*`, `prisma`, `sharp`, `@aws-sdk/client-s3` 等） |
| `apps/web/package.json` | Next.js 前端依赖（`next`, `react`, `tailwindcss`, `shadcn` 等） |
| `apps/admin/package.json` | Vite + Vue 管理后台依赖 |
| `packages/shared/package.json` | 内部共享包 `@maple/shared`，通过 `exports` 暴露 `dist/index.js` 与类型定义 |

## 3. 架构与约定

### 3.1 工作区内包引用
- 三个应用均通过 `workspace:*` 引用内部共享包：
  ```json
  "dependencies": { "@maple/shared": "workspace:*" }
  ```
  在 `pnpm-lock.yaml` 中体现为 `version: link:../../packages/shared`，即**不发布到 registry**，而是本地符号链接。这是本仓库唯一的“内部包”分发方式。

### 3.2 版本声明风格
- 生产依赖普遍使用**精确版本号**（如 `"zod": "4.6.7"`、`"@nestjs/core": "12.6.3"`、`"next": "16.4.6"`），而非范围符。
- 少数 UI 类依赖使用 caret 范围（如 `vue: ^3.5.24`、`vite: ^7.2.4`、`@vitejs/plugin-vue: ^6.0.2`），但被 lockfile 解析为确定版本。
- 根 `package.json` 的 `devDependencies` 仅声明 `typescript` 与 `@types/node`，其余 dev 工具由各子包自行声明。

### 3.3 原生构建与供应链安全
- `pnpm-workspace.yaml` 显式开启 `allowBuilds` 白名单，仅允许以下包执行 install/build 脚本：
  `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`。
  其余包默认阻断脚本执行，属于**最小化原生构建面**的安全约定。
- 同时通过 `minimumReleaseAgeExclude` 豁免了 `@aws-sdk/client-s3@3.1181.0` 的“最低发布冷却期”检查，注释说明是“本项目锁定了这些较新的精确版本”。

### 3.4 构建与脚本编排
- 根脚本统一通过 `pnpm --filter <pkg>` 调用各工作区脚本，例如：
  - `build`: 依次 build shared → api → web → admin
  - `dev`: `pnpm --parallel --filter @maple/web --filter @maple/api --filter @maple/admin dev`
  - `typecheck`: 先 build shared，再 `-r typecheck` 递归执行
- Docker 镜像（`apps/*/Dockerfile`）与 `docker-compose.yml` 负责运行时基础设施（Postgres、rustfs），不属于 JS 依赖范畴。

## 4. 约定与约束

- **包管理器固定**: 根 `package.json` 的 `packageManager` 字段与 `pnpm-lock.yaml` 共同锁定 pnpm 版本为 `12.10.1`；Node 版本要求 `>=22.12`（`engines`）。
- **无 vendoring**: 未使用 `vendor/` 或 `third_party/` 等源码级 vendoring，依赖全部通过 pnpm 从 registry 解析并写入 `pnpm-lock.yaml`。
- **无私有 registry**: 仓库内未发现任何 `registry` / `npmRegistry` / `private-registry` 配置，也未见 `.npmrc` 文件；所有第三方依赖来自公共 npm 源。
- **内部包不发布**: `packages/shared` 标记 `"private": true`，并通过 `exports` 字段以 ESM 形式暴露 `./dist/index.js` 与 `./dist/index.d.ts`，仅在工作区内以 `workspace:*` 链接方式使用。
- **原生构建受控**: 除 `pnpm-workspace.yaml` 的 `allowBuilds` 白名单外，其他包不允许执行安装脚本。
- **依赖更新策略**: 通过 `pnpm-lock.yaml` 的精确版本 + `minimumReleaseAgeExclude` 豁免机制控制新版本的引入节奏（注释明确指向“供应链冷却期”）。