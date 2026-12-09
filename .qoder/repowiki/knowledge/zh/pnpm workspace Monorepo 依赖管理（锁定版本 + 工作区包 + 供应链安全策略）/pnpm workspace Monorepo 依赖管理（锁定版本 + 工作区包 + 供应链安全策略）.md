---
kind: dependency_management
name: pnpm workspace Monorepo 依赖管理（锁定版本 + 工作区包 + 供应链安全策略）
category: dependency_management
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - pnpm-lock.yaml
    - .nvmrc
    - packages/shared/package.json
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
---

## 1. 使用的系统/工具

- **包管理器**: pnpm，根 `package.json` 通过 `"packageManager": "pnpm@12.10.1"` 声明固定版本；Node 版本由 `.nvmrc`（值为 `22`）与根 `engines.node: ">=22.12"` 共同约束。
- **Monorepo 组织**: `pnpm-workspace.yaml` 将 `apps/*` 与 `packages/*` 纳入工作区，形成三个应用（`@maple/web`、`@maple/api`、`@maple/admin`）+ 一个共享库（`@maple/shared`）的结构。
- **锁文件**: 根目录存在 `pnpm-lock.yaml`，所有第三方依赖版本由该锁文件统一锁定，不依赖 npm registry 的语义解析。
- **构建脚本编排**: 根 `package.json` 的 `build` / `dev` / `typecheck` 等脚本使用 `pnpm --filter <pkg>` 精确触发各工作区包的脚本，`build` 顺序为 `shared → api → web → admin`，保证类型契约先于消费者构建。

## 2. 关键文件

- `package.json` — 根工作区入口，声明 `packageManager`、`engines`、跨包脚本。
- `pnpm-workspace.yaml` — 工作区成员列表、原生模块白名单、供应链冷却期豁免。
- `pnpm-lock.yaml` — 全仓库依赖树与版本的权威锁定文件。
- `packages/shared/package.json` — 内部包 `@maple/shared`，仅依赖 `zod@4.6.7`，通过 `exports` 暴露 `./dist/index.js` 与 `./dist/index.d.ts`，`files: ["dist"]` 限定发布产物。
- `apps/{api,web,admin}/package.json` — 三个应用的依赖声明，均以 `"@maple/shared": "workspace:*"` 引用内部包。
- `.nvmrc` — 指定 Node 主版本 `22`。

## 3. 架构与约定

- **内部包通过 `workspace:*` 协议引用**：`@maple/web`、`@maple/api`、`@maple/admin` 都以 `"@maple/shared": "workspace:*"` 声明对共享 Zod 契约包的依赖，pnpm 在工作区内直接链接到本地 `packages/shared`，无需发布到 registry。
- **共享包只暴露编译产物**：`@maple/shared` 的 `exports` 字段同时提供 `types` 和 `import` 入口，`files` 仅包含 `dist`，确保源码不会随包被消费方误用。
- **依赖版本全部精确锁定**：除少数 UI 类依赖（如 `vue`、`vite`、`shadcn`、`cn`）使用 `^` 前缀外，核心运行时依赖（NestJS、Next.js、Prisma、Zod、React、Tailwind 等）均写死具体版本号（例如 `@nestjs/core: 12.6.3`、`next: 16.4.6`、`zod: 4.6.7`），配合 `pnpm-lock.yaml` 保证可复现安装。
- **原生二进制依赖显式放行**：`pnpm-workspace.yaml` 的 `allowBuilds` 白名单仅允许 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 执行安装脚本，其余包默认阻断 build script，降低供应链风险。
- **供应链冷却期豁免**：`minimumReleaseAgeExclude` 中仅豁免 `@aws-sdk/client-s3@3.1181.0`，说明该版本因较新而被 pnpm 的供应链冷却策略拦截，需要显式放开。
- **TypeScript 版本统一**：根与 `apps/api` 的 `devDependencies` 都声明 `typescript: 6.0.3`，`apps/web` 也使用相同版本，避免多包间类型不一致。

## 4. 约定与约束

- **包管理器固定**：根 `package.json` 的 `packageManager` 字段强制使用 pnpm `12.10.1`，开发者需通过 corepack 或 pnpm 自身安装对应版本。
- **Node 版本约束**：`.nvmrc` 与根 `engines.node: ">=22.12"` 共同约束运行环境主版本为 Node 22。
- **内部包必须通过 `workspace:*` 引用**：三个应用对 `@maple/shared` 的依赖写法一致为 `"workspace:*"`，这是工作区内共享契约的唯一约定方式。
- **共享包发布产物受控**：`@maple/shared` 的 `files` 仅包含 `dist`，且 `exports` 同时声明 `types` 与 `import`，源码不得被外部消费。
- **原生模块构建需白名单**：任何新增需要编译原生代码的依赖，需在 `pnpm-workspace.yaml` 的 `allowBuilds` 中显式添加，否则安装会被阻断。
- **新版本依赖需评估供应链冷却期**：若引入的包被 pnpm 的 minimum release age 策略拦截，需在 `minimumReleaseAgeExclude` 中按包名+精确版本追加豁免（当前仅 `@aws-sdk/client-s3@3.1181.0`）。
- **构建顺序约定**：根 `build` 脚本严格按 `shared → api → web → admin` 顺序执行，新增工作区包时应遵循此依赖顺序或在脚本中调整。
- **数据库迁移命令集中在 API 包**：`db:migrate`、`db:deploy`、`db:seed` 等脚本在 `apps/api/package.json` 中定义，并通过根脚本 `pnpm --filter @maple/api db:*` 转发，其他包不直接操作 Prisma。