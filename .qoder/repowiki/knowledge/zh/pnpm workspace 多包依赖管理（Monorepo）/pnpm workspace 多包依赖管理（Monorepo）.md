---
kind: dependency_management
name: pnpm workspace 多包依赖管理（Monorepo）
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
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - apps/admin/Dockerfile
---

## 1. 使用的系统/工具

- **包管理器**：pnpm（版本 `12.10.1`，通过根 `package.json` 的 `packageManager` 字段与 `.nvmrc` 中的 Node `22` 共同锁定运行环境）。
- **工作区**：`pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 两个 glob，将 `@maple/api`、`@maple/web`、`@maple/admin`、`@maple/shared` 四个包纳入同一 workspace。
- **锁文件**：根目录 `pnpm-lock.yaml` 作为唯一权威依赖快照，提交到仓库；Dockerfile 注释明确使用 corepack 安装 pnpm `12.10.1` 以对齐 `packageManager`。
- **私有包**：`@maple/shared` 是内部包，通过 `workspace:*` 协议在 api/web/admin 三个应用中被引用，不发布到 npm registry。
- **原生构建白名单**：`pnpm-workspace.yaml` 中 `allowBuilds` 显式允许 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、esbuild、prisma、sharp 执行安装脚本（编译原生二进制），其余包默认阻断 build script，属于供应链安全策略。
- **供应链冷却期豁免**：`minimumReleaseAgeExclude` 为 `@aws-sdk/client-s3@3.1181.0` 单独放行，说明该版本被刻意跳过 pnpm 的 minimum release age 检查。

## 2. 关键文件

- `package.json`（根）：声明 `packageManager: "pnpm@12.10.1"`、`engines.node >=22.12`，以及跨包编排脚本（`dev`、`build`、`typecheck`、`db:migrate`、`db:deploy`、`db:seed`、`infra:*`、`stack:*`、`deploy*`、`verify:api`）。
- `pnpm-workspace.yaml`：workspace 成员 + `allowBuilds` + `minimumReleaseAgeExclude`。
- `pnpm-lock.yaml`：完整依赖树锁定。
- `packages/shared/package.json`：内部契约包，仅依赖 `zod@4.6.7`，通过 `exports` 暴露 `./dist/index.js` 与类型声明，`files: ["dist"]` 限定发布内容。
- `apps/api/package.json`：NestJS 后端，依赖 `@nestjs/*`、`@prisma/client`、`pg`、`@aws-sdk/client-s3`、`sharp`、`zod`、`@node-rs/argon2` 等。
- `apps/web/package.json`：Next.js 前端，依赖 `next@16.4.6`、`react@19`、`tailwindcss@4`、`@milkdown/*`、`mermaid`、`shiki` 等。
- `apps/admin/package.json`：Vite + Vue 3 管理端，依赖 `vue@^3.5.24`、`vue-router@^4.6.3`、`vite@^7.2.4`。
- `apps/*/Dockerfile`：均基于 `node:22-bookworm-slim` + corepack 固定 pnpm `12.10.1`。
- `.nvmrc`：Node `22`。

## 3. 架构与约定

- **Monorepo 分层**：`packages/shared` 存放 API/Web/Admin 共享的 Zod schema、DTO、常量（如 `auth.ts`、`posts.ts`、`llm.ts`、`embedding.ts` 等），通过 `workspace:*` 被三方消费，避免重复定义。
- **版本策略**：所有第三方依赖在各自 `package.json` 中以**精确版本号**声明（如 `zod@4.6.7`、`next@16.4.6`、`@nestjs/core@12.6.3`、`@aws-sdk/client-s3@3.1181.0`），只有少数 UI 类库（Vue/Vite/Tailwind 生态）使用 `^` 前缀。这与 `pnpm-workspace.yaml` 中对 `@aws-sdk/client-s3` 的 `minimumReleaseAgeExclude` 豁免相呼应——精确版本 + 锁文件是主要约束手段。
- **构建顺序**：根 `build` 脚本按 `shared → api → web → admin` 顺序 `--filter` 调用，保证 shared 先编译出 `dist` 再被其他包引用。
- **TypeScript 共享**：根 `tsconfig.base.json` 被各子包复用，配合 `packages/shared` 的 `exports` 提供类型。
- **数据库依赖**：Prisma（`prisma@7.10.1` + `@prisma/client@7.10.1` + `@prisma/adapter-pg@7.10.1`）集中在 `apps/api`，迁移与 seed 通过根脚本 `pnpm --filter @maple/api db:*` 统一入口。

## 4. 约定与约束

- **必须使用 pnpm**：根 `package.json` 的 `packageManager` 字段与 Dockerfile 注释强制 pnpm `12.10.1`，CI/Docker 构建通过 corepack 拉取对应版本。
- **Node 版本约束**：`engines.node >=22.12` 与 `.nvmrc` 的 `22` 共同约束运行时。
- **原生模块需显式授权**：`pnpm-workspace.yaml` 的 `allowBuilds` 只放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、esbuild、prisma、sharp；未列入的包若带 install/build script 会被 pnpm 拒绝。
- **新包最小发布年龄豁免需显式声明**：`minimumReleaseAgeExclude` 中仅列出 `@aws-sdk/client-s3@3.1181.0`，新增类似豁免需在此追加。
- **内部包通过 workspace 协议引用**：`@maple/shared` 在 api/web/admin 中均以 `"@maple/shared": "workspace:*"` 引用，禁止直接写 npm 版本。
- **无私有 npm registry 配置**：仓库中未发现 `.npmrc` / `pnpm.config.*` 中的 `registry` 或 `@maple/*` scope 注册表指向，所有依赖均来自公共 npm registry（由 `pnpm-lock.yaml` 体现）。
- **依赖更新流程**：通过根脚本 `pnpm --filter <pkg>` 对单个包操作，`typecheck` 会先 build shared 再 `-r typecheck` 全量校验类型，可作为升级后的回归门禁。