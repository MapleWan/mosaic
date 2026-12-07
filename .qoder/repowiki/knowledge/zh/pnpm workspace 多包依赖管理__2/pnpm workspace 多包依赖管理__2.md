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

- 包管理器：pnpm（根 `package.json` 中声明 `"packageManager": "pnpm@12.10.1"`，配合 `.nvmrc` 与 `engines.node >=22.12` 锁定 Node 版本）。
- 工作区：`pnpm-workspace.yaml` 将 `apps/*` 与 `packages/*` 纳入同一 workspace，所有包通过 `pnpm install` 在仓库根安装，生成根级 `pnpm-lock.yaml` 作为唯一锁文件。
- 私有包：`@maple/shared` 是内部共享类型包，通过 `workspace:*` 协议在 `apps/api`、`apps/web`、`apps/admin` 中引用，不发布到 npm registry。
- 原生构建白名单：`pnpm-workspace.yaml` 的 `allowBuilds` 显式允许 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 执行安装脚本；其余依赖默认阻断 build scripts。
- 供应链冷却期豁免：`minimumReleaseAgeExclude` 为 `@aws-sdk/client-s3@3.1181.0` 单独放行，避免 pnpm 对刚发布的包进行安全冷却拦截。

## 2. 关键文件

- 根：`package.json`（顶层脚本聚合各子包）、`pnpm-workspace.yaml`（workspace + allowBuilds + minimumReleaseAgeExclude）、`pnpm-lock.yaml`（锁文件）、`.nvmrc`。
- 应用：
  - `apps/api/package.json`（NestJS + Prisma + AWS S3 SDK + Zod + sharp + argon2）
  - `apps/web/package.json`（Next.js 16 + React 19 + Tailwind v4 + shadcn/ui + Milkdown + Mermaid + Shiki）
  - `apps/admin/package.json`（Vue 3 + Vite + vue-router）
- 共享包：`packages/shared/package.json`（仅依赖 `zod`，通过 `exports` 暴露 `dist/index.js` 与 `dist/index.d.ts`）。

## 3. 架构与约定

- **Monorepo 分层**：`apps/*` 为可独立部署的应用（API / Web / Admin），`packages/*` 为纯 TypeScript 共享包。应用之间不直接互相依赖，统一通过 `@maple/shared` 交换类型与 schema。
- **依赖版本策略**：生产依赖使用精确版本号（如 `next: 16.4.6`、`react: 19.3.1`、`@nestjs/core: 12.6.3`、`zod: 4.6.7`），devDependencies 中 `typescript` 在所有包中统一为 `6.0.3`，保证跨包类型一致。
- **构建顺序约定**：根 `scripts.build` 先 `pnpm --filter @maple/shared build`，再依次构建 api → web → admin，确保 shared 的 `dist` 先行产出。
- **TypeScript 配置复用**：各包 `tsconfig.json` 继承根 `tsconfig.base.json`，`typecheck` 脚本在根层以 `pnpm -r typecheck` 串行执行。
- **Prisma 集成**：`apps/api` 内 `prisma/schema.prisma` 与 `migrations/` 目录由 `prisma` CLI 驱动，`pnpm-workspace.yaml` 中 `@prisma/client`、`@prisma/engines`、`prisma` 被加入 `allowBuilds` 以允许编译原生引擎。
- **Docker 构建**：每个 app 自带 `Dockerfile`，镜像内基于 Node 运行已安装的 `node_modules`（由 pnpm 在 CI/本地预装），未使用 `pnpm store` 或离线缓存策略。

## 4. 约定与约束

- **包管理器锁定**：根 `package.json` 的 `packageManager` 字段强制使用 pnpm 12.10.1；Node 版本由 `engines.node` 与 `.nvmrc` 共同约束。
- **Workspace 引用规范**：内部包统一使用 `"@maple/shared": "workspace:*"`，禁止写死具体版本。
- **构建脚本白名单**：除 `allowBuilds` 列出的 6 个包外，其他依赖不得执行安装脚本（由 pnpm 默认行为 + `pnpm-workspace.yaml` 的 `allowBuilds` 共同实现）。
- **供应链冷却期豁免**：仅 `@aws-sdk/client-s3@3.1181.0` 被排除在 `minimumReleaseAgeExclude` 之外，其他包仍受 pnpm 的安全冷却策略保护。
- **构建顺序**：必须先构建 `@maple/shared`，再由 api/web/admin 消费其 `dist` 输出（由根 `scripts.build` 与 `scripts.typecheck` 强制执行）。
- **版本对齐**：`typescript`、`@types/node` 等工具链在各包中保持相同精确版本，避免类型不一致问题。