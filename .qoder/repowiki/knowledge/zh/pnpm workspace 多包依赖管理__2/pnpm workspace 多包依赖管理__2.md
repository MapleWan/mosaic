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

## 1. 使用的系统/工具

- **包管理器**: pnpm（根 `package.json` 中声明 `"packageManager": "pnpm@12.10.1"`，配合 `.nvmrc` 指定 Node 版本 `22`，根 `package.json` 的 `engines.node >=22.12` 进一步约束运行时版本）。
- **工作区**: `pnpm-workspace.yaml` 将 `apps/*` 与 `packages/*` 纳入同一 workspace，实现跨包共享依赖与本地引用。
- **锁文件**: 根目录 `pnpm-lock.yaml` 作为唯一锁定源，所有子包的精确版本均被记录。
- **私有包**: 通过 `workspace:*` protocol 引用内部包 `@maple/shared`，不发布到 npm registry。
- **原生构建白名单**: `pnpm-workspace.yaml` 中的 `allowBuilds` 显式允许 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 执行安装脚本（编译原生二进制）。
- **供应链冷却期豁免**: `minimumReleaseAgeExclude` 对 `@aws-sdk/client-s3@3.1181.0` 做豁免，因为该版本较新会被 pnpm 默认阻断。

## 2. 关键文件

- 根: `package.json`（顶层 scripts 统一编排 `dev` / `build` / `typecheck` / `db:*` / `infra:*` / `deploy*`）、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`.nvmrc`。
- 应用包:
  - `apps/api/package.json` — NestJS API，依赖 `@nestjs/*`、`@prisma/*`、`pg`、`zod`、`sharp`、`@aws-sdk/client-s3` 等。
  - `apps/web/package.json` — Next.js 主站，依赖 `next`、`react`、`tailwindcss`、`@milkdown/*`、`mermaid`、`shadcn` 等。
  - `apps/admin/package.json` — Vue3 + Vite 管理后台，依赖 `vue`、`vue-router`、`vite`、`vue-tsc`。
- 共享包: `packages/shared/package.json` — 暴露 `dist/index.js` 与 `dist/index.d.ts`，仅依赖 `zod`，被其他三个包以 `workspace:*` 引用。

## 3. 架构与约定

- **Monorepo 结构**: 每个应用和共享库都是独立的 npm package（均有独立 `package.json`），但由根 pnpm workspace 统一管理。`apps/*` 是应用，`packages/*` 是共享类型/逻辑包。
- **内部依赖协议**: 所有对外部包的引用使用**精确版本号**（如 `"@nestjs/core": "12.6.3"`、`"next": "16.4.6"`、`"zod": "4.6.7"`），而内部包一律用 `"@maple/shared": "workspace:*"`，避免版本漂移。
- **构建顺序**: 根 `scripts.build` 先 `pnpm --filter @maple/shared build`，再依次构建 api → web → admin，保证 `@maple/shared` 的 `dist` 先行产出。
- **TypeScript 配置**: 根有 `tsconfig.base.json`，各包各自 `tsconfig.json`；`typecheck` 脚本先 build shared 再 `-r typecheck` 递归检查。
- **Prisma 集成**: `apps/api` 内嵌 `prisma/` 目录与 `prisma.config.ts`，通过 `db:migrate` / `db:deploy` / `db:seed` 脚本驱动数据库迁移与种子数据。
- **Docker 编排**: `docker-compose.yml` 编排 PostgreSQL、RustFS 等基础设施，配合 `scripts/prepare-data-dir.sh` 初始化数据目录。

## 4. 约定与约束

- **Node 版本**: `.nvmrc` 固定为 `22`，`package.json` 的 `engines.node` 要求 `>=22.12`，二者共同约束开发/CI 环境。
- **pnpm 版本**: 根 `package.json` 的 `packageManager` 字段锁定 `pnpm@12.10.1`，确保团队与 CI 使用相同 pnpm 行为。
- **依赖版本策略**: 生产依赖使用**精确版本**（无 `^`/`~` 前缀），只有少数 UI 类依赖使用 `^`（如 `vue ^3.5.24`、`vite ^7.2.4`、`vue-tsc ^3.2.1`、`@vitejs/plugin-vue ^6.0.2`、`cn ^0.5.2`、`shadcn ^4.23.1`），其余全部精确锁定，变更需显式升级并重新生成 `pnpm-lock.yaml`。
- **原生模块构建白名单**: 除 `pnpm-workspace.yaml` 的 `allowBuilds` 列出的包外，其他包不得执行安装脚本（默认阻断），这是安全约束。
- **供应链冷却期**: 新增依赖若版本过新会被 pnpm 阻断，除非在 `minimumReleaseAgeExclude` 中显式豁免（当前仅豁免 `@aws-sdk/client-s3@3.1181.0`）。
- **内部包发布范围**: `packages/shared` 标记 `private: true` 且 `files: ["dist"]`，仅通过 workspace 协议消费，不发布到公共 registry。
- **环境变量与部署**: 根提供 `scripts/use-env.sh` 切换 `.env.develop` / `.env.production`，并通过 `scripts/deploy.sh`、`scripts/deploy-production.sh` 完成部署流程；`verify-api.sh` 用于部署后验证。
- **未使用私有 registry / GOPRIVATE**: 仓库中未发现 `.npmrc`、`.pnpmrc`、`registry` 或 `GOPRIVATE` 相关配置，所有第三方依赖均来自公共 npm registry。