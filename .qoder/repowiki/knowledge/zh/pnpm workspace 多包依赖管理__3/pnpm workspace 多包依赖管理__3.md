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
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 使用的系统/方法

仓库采用 **pnpm workspace** 作为唯一的 JavaScript/TypeScript 依赖管理方案，配合 `pnpm-lock.yaml` 锁文件保证可复现安装。

- 根 `package.json` 通过 `"packageManager": "pnpm@12.10.1"` 与 `engines.node >=22.12` 锁定 pnpm 版本与 Node 版本。
- 根 `pnpm-workspace.yaml` 声明工作区：`apps/*`（api、web、admin）+ `packages/*`（shared）。
- 所有子包以 `@maple/*` 命名空间发布（`@maple/api`、`@maple/web`、`@maple/admin`、`@maple/shared`），内部包之间通过 `workspace:*` 协议引用，不经过 npm registry。

## 2. 关键文件

- `package.json`（根）：顶层脚本编排各 workspace 的 dev/build/typecheck/db 命令，使用 `pnpm --filter @maple/<pkg>` 精确选择包。
- `pnpm-workspace.yaml`：定义 packages 目录与 `allowBuilds` / `minimumReleaseAgeExclude` 策略。
- `pnpm-lock.yaml`：全局锁文件（未展开）。
- `apps/api/package.json`：NestJS 后端，依赖 `@prisma/client`、`pg`、`@aws-sdk/client-s3`、`sharp`、`@node-rs/argon2` 等原生/二进制依赖。
- `apps/web/package.json`：Next.js 前端，依赖 `next`、`react`、`tailwindcss`、`shadcn`、`mermaid` 等。
- `apps/admin/package.json`：Vite + Vue3 管理后台，依赖 `vue`、`vite`、`vue-router`。
- `packages/shared/package.json`：共享类型包，仅依赖 `zod`，通过 `exports` 暴露 `./dist/index.js` 与 `./dist/index.d.ts`。

## 3. 架构与约定

- **Monorepo 结构**：`apps/` 下为可独立运行的应用（api、web、admin），`packages/` 下为被应用引用的共享库。`@maple/shared` 是跨端共享的类型与 schema 来源。
- **版本策略**：生产依赖普遍使用**精确版本号**（如 `"next": "16.4.6"`、`"@nestjs/core": "12.6.3"`、`"zod": "4.6.7"`），而非范围符号；少数 UI 类依赖（如 `vue`、`vite`、`vue-router`、`cn`、`shadcn`）使用 `^` 前缀以允许小版本升级。
- **构建期依赖隔离**：`devDependencies` 中集中放置 TypeScript、测试框架（vitest）、CLI（nest-cli、vite、@nestjs/cli）等工具链，运行时依赖只保留 `dependencies`。
- **原生/编译型依赖白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`，其余包默认阻断 build script，防止意外执行任意代码。
- **供应链冷却豁免**：`minimumReleaseAgeExclude` 针对 `@aws-sdk/client-s3@3.1181.0` 豁免 pnpm 的 minimum release age 检查，因为该版本较新但已被锁定。
- **无私有注册表配置**：仓库中未发现 `.npmrc`、`.pnpmrc` 或任何 `registry` / `authToken` / `private-registry` 配置，依赖全部来自公共 npm registry。
- **Docker 层**：`apps/*/Dockerfile` 与根 `docker-compose.yml` 负责容器化部署，但不参与依赖解析（依赖在镜像构建阶段由 pnpm 解析并写入 `node_modules`）。

## 4. 约定与约束

- 新增 workspace 包需同时放入 `apps/*` 或 `packages/*` 目录，才能被 `pnpm-workspace.yaml` 自动纳入（否则不会被 `--filter` 识别）。
- 包间引用统一使用 `"@maple/shared": "workspace:*"` 协议，禁止直接写版本号。
- 需要编译原生模块的包需在 `pnpm-workspace.yaml` 的 `allowBuilds` 中显式添加，否则 pnpm 会拒绝安装。
- 若引入较新的包版本触发 minimum release age 报错，需在 `minimumReleaseAgeExclude` 中添加精确条目（当前仅 `@aws-sdk/client-s3@3.1181.0`）。
- 根 `package.json` 的 scripts 是统一的入口（`dev`、`build`、`typecheck`、`db:migrate`、`db:deploy`、`db:seed`），新增包应遵循 `pnpm --filter @maple/<pkg>` 的调用方式以保持脚本一致。
- 无 vendoring（无 `vendor/` 或 `lib/` 内嵌第三方源码），也无私有 npm registry 配置，依赖完全托管于公共 npm 源并由 `pnpm-lock.yaml` 锁定。