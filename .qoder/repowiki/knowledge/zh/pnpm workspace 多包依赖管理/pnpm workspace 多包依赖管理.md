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

## 1. 使用的系统/方案

- **包管理器**: pnpm（根 `package.json` 中声明 `"packageManager": "pnpm@12.10.1"`，并通过 `.nvmrc` 约束 Node 版本 `>=22.12`）。
- **工作区**: 使用 `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 两个目录为 workspace 包。
- **锁文件**: 仓库根存在 `pnpm-lock.yaml`，作为唯一权威锁定源，未使用 npm/yarn 的 lockfile。
- **私有包**: 通过 `workspace:*` protocol 引用内部共享包 `@maple/shared`，由 pnpm workspace 在本地解析，不发布到 npm registry。
- **原生构建白名单**: 通过 `allowBuilds` 显式允许 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 执行安装脚本；其余包默认阻断 build script，属于安全加固策略。
- **供应链冷却期豁免**: `minimumReleaseAgeExclude` 中豁免了 `@aws-sdk/client-s3@3.1181.0`，说明该精确版本被有意跳过 pnpm 的 minimum release age 检查。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `package.json` | 根脚本编排：`dev`、`build`、`typecheck`、`db:*`、`infra:*`、`deploy*` 等统一入口，全部通过 `pnpm --filter <pkg>` 分发到子包 |
| `pnpm-workspace.yaml` | 定义 workspace 包路径 + `allowBuilds` + `minimumReleaseAgeExclude` |
| `pnpm-lock.yaml` | 全仓依赖锁定文件 |
| `apps/api/package.json` | NestJS API 依赖（NestJS 12、Prisma 7、Zod 4、AWS SDK S3、pg、sharp 等） |
| `apps/web/package.json` | Next.js 16 + React 19 + Tailwind v4 + Milkdown 编辑器依赖 |
| `apps/admin/package.json` | Vite + Vue 3 管理后台依赖 |
| `packages/shared/package.json` | 共享类型包，仅依赖 `zod`，通过 `exports` 暴露 `dist/index.js` 与 `dist/index.d.ts` |
| `.nvmrc` | 固定 Node 版本要求 |

## 3. 架构与约定

- **Monorepo 结构**: 根 `package.json` 只保留顶层脚本与 `devDependencies`（`typescript`、`@types/node`），业务依赖下沉到各 app 包的 `package.json`。`apps/api`、`apps/web`、`apps/admin`、`packages/shared` 各自维护自己的 `dependencies` / `devDependencies`。
- **内部包协议**: 所有消费方通过 `"@maple/shared": "workspace:*"` 引用共享包，版本号不参与语义化比较，由 pnpm 在工作区内解析。
- **构建顺序**: 根 `build` 脚本显式按 `shared → api → web → admin` 顺序执行，保证 `@maple/shared` 先编译出 `dist`。
- **TypeScript 共享**: 根 `tsconfig.base.json` 被各子包引用，保持跨包类型配置一致。
- **原生二进制处理**: 需要编译原生模块的包（如 `@node-rs/argon2`、`sharp`、Prisma engines）必须在 `pnpm-workspace.yaml` 的 `allowBuilds` 中登记，否则 pnpm 会拒绝安装。
- **Docker 构建**: 各 app 目录下均有 `Dockerfile`，依赖安装发生在容器内，因此 `pnpm-lock.yaml` 同样用于 Docker 镜像内的确定性安装。

## 4. 约定与约束

- **包管理器强制**: 根 `package.json` 的 `packageManager` 字段指定 pnpm 12.10.1，配合 `.nvmrc` 的 Node `>=22.12`，构成环境约束。
- **Workspace 包范围**: 只有 `apps/*` 和 `packages/*` 下的包会被 pnpm 识别为 workspace 成员（见 `pnpm-workspace.yaml`）。
- **构建脚本白名单**: 除 `allowBuilds` 列出的 6 个包外，其他包不得执行安装脚本（`pnpm-workspace.yaml` 中的默认行为）。
- **最小发布年龄豁免**: 仅 `@aws-sdk/client-s3@3.1181.0` 被加入 `minimumReleaseAgeExclude`，其余包仍受 pnpm 默认冷却期保护。
- **内部包版本协议**: 所有对 `@maple/shared` 的引用统一使用 `workspace:*`，不使用具体语义化版本。
- **依赖版本风格**: 生产依赖普遍使用**精确版本**（如 `next: "16.4.6"`、`react: "19.3.1"`、`@nestjs/core: "12.6.3"`），仅少数 UI 类依赖使用 `^` 前缀（如 `vue: ^3.5.24`、`vite: ^7.2.4`、`shadcn: ^4.23.1`、`cn: ^0.5.2`）。
- **数据库迁移工具**: Prisma 作为 `devDependencies` 引入（`prisma` CLI 与 `@prisma/client` 同版本 `7.10.1`），通过 `apps/api/package.json` 的 `scripts` 暴露 `db:migrate`、`db:deploy`、`db:seed` 命令。
- **无私有 registry 配置**: 未发现 `.npmrc` / `.pnpmrc` 中配置私有 registry 或 `GOPRIVATE` 等代理设置，依赖均从公共 npm registry 拉取。